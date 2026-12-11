import mongoose from "mongoose";
import Expense from "../../models/Expense.model.js";
import Friendship from "../../models/Friendship.model.js";
import Group from "../../models/Group.model.js";
import Settlement from "../../models/Settlement.model.js";
import User from "../../models/User.model.js";
import { ApiError } from "../../utils/ApiError.js";
import { activeExpenseFilter } from "../../utils/expenseRevisions.js";
import { memberEntry } from "../../utils/groupMembers.js";
import { add } from "../../utils/money.js";
import { signedPaiseToRupees } from "../../utils/balanceUtils.js";
import { paiseToRupees } from "../expenses/expenseMoney.js";
import {
  MAX_ANALYTICS_EXPORT_ROWS,
  paiseToCsvMoney,
  serializeAnalyticsCsv,
} from "./analytics.csv.js";
import { calculateAnalyticsBudget } from "./analytics.budget.js";
import {
  analyticsTimeZoneDateKey,
  shiftAnalyticsDateKey,
} from "./analytics.validators.js";

const CATEGORY_LABELS = {
  food: "Food",
  travel: "Travel",
  rent: "Rent",
  shopping: "Shopping",
  other: "Other",
};
const WEEKDAY_LABELS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const DAY_MS = 24 * 60 * 60 * 1000;
const pad = (value) => String(value).padStart(2, "0");
const getId = (value) => (value?._id ?? value)?.toString();
const addPaise = add;
const toUtcDate = (key) => new Date(`${key}T00:00:00.000Z`);
const ordinal = (key) => Date.parse(`${key}T00:00:00.000Z`);

const localDateTimeToUtc = (key, timeZone) => {
  const [year, month, day] = key.split("-").map(Number);
  const desired = Date.UTC(year, month - 1, day);
  let timestamp = desired;
  const formatter = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const parts = Object.fromEntries(
      formatter.formatToParts(new Date(timestamp)).map(({ type, value }) => [type, value]),
    );
    const asUtc = Date.UTC(
      Number(parts.year),
      Number(parts.month) - 1,
      Number(parts.day),
      Number(parts.hour),
      Number(parts.minute),
      Number(parts.second),
    );
    const correction = desired - asUtc;
    timestamp += correction;
    if (correction === 0) break;
  }
  return new Date(timestamp);
};

const inclusiveDays = (from, to) => Math.round((ordinal(to) - ordinal(from)) / DAY_MS) + 1;
const firstOfMonth = (key) => `${key.slice(0, 7)}-01`;
const lastOfMonth = (key) => {
  const [year, month] = key.split("-").map(Number);
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${key.slice(0, 7)}-${pad(last)}`;
};
const mondayBucket = (key) => {
  const date = toUtcDate(key);
  return shiftAnalyticsDateKey(key, -((date.getUTCDay() + 6) % 7));
};
const monthBucket = (key) => key.slice(0, 7);
const percent = (part, total) =>
  total === 0 ? 0 : Number(((part / total) * 100).toFixed(2));
const hasOwnSplit = (expense, userId) =>
  expense.splits.find((split) => getId(split.user) === userId);

const ownAcceptedSharePaise = (expense, userId) => {
  const split = hasOwnSplit(expense, userId);
  return split?.status === "accepted" ? split.amountPaise : 0;
};

const youPaidPaise = (expense, userId) => {
  if (getId(expense.paidBy) !== userId) return 0;
  const isSelfExpense =
    expense.splits.length === 1 && getId(expense.splits[0].user) === userId;
  const allFriendSplitsRejectedOrPending =
    !isSelfExpense
    && expense.splits
      .filter((split) => getId(split.user) !== userId)
      .every((split) => split.status === "rejected" || split.status === "pending");
  return isSelfExpense || !allFriendSplitsRejectedOrPending ? expense.totalPaise : 0;
};

const makeExpenseMatch = ({ userId, dateFrom, dateTo, groupId, friendId, category }) => {
  const id = new mongoose.Types.ObjectId(userId);
  const clauses = [
    { $or: [{ paidBy: id }, { splits: { $elemMatch: { user: id } } }] },
    { date: { $gte: dateFrom, $lt: dateTo } },
  ];
  if (groupId) clauses.push({ group: new mongoose.Types.ObjectId(groupId) });
  if (friendId) {
    const friend = new mongoose.Types.ObjectId(friendId);
    clauses.push({
      $or: [
        { paidBy: id, "splits.user": friend },
        { paidBy: friend, "splits.user": id },
      ],
    });
  }
  if (category) clauses.push({ category });
  return activeExpenseFilter({ $and: clauses });
};

export const buildAnalyticsExpensePipeline = (options) => {
  const timeZone = options.timeZone ?? options.tz ?? "UTC";
  const granularity = options.granularity ?? "day";
  const unit = granularity === "month" ? "month" : granularity === "week" ? "week" : "day";
  const dateExpression = { $ifNull: ["$date", "$createdAt"] };
  const truncatedDate = {
    $dateTrunc: {
      date: dateExpression,
      unit,
      timezone: timeZone,
      ...(unit === "week" ? { startOfWeek: "monday" } : {}),
    },
  };
  return [
    { $match: makeExpenseMatch(options) },
    {
      $project: {
        _id: 1,
        paidBy: 1,
        splits: 1,
        totalPaise: 1,
        date: 1,
        createdAt: 1,
        description: 1,
        category: 1,
        group: 1,
        analyticsLocalDate: {
          $dateToString: {
            format: "%Y-%m-%d",
            date: dateExpression,
            timezone: timeZone,
          },
        },
        analyticsBucket: {
          $dateToString: {
            format: granularity === "month" ? "%Y-%m" : "%Y-%m-%d",
            date: truncatedDate,
            timezone: timeZone,
          },
        },
      },
    },
  ];
};

const resolveGranularity = (requested, days) => {
  if (requested !== "auto") return requested;
  if (days <= 31) return "day";
  if (days <= 180) return "week";
  return "month";
};

const makeSeriesBuckets = (from, to, granularity) => {
  const buckets = [];
  let key;
  let last;
  if (granularity === "day") {
    key = from;
    last = to;
  } else if (granularity === "week") {
    key = mondayBucket(from);
    last = mondayBucket(to);
  } else {
    key = monthBucket(from);
    last = monthBucket(to);
  }

  while (key <= last) {
    buckets.push(key);
    if (granularity === "day") {
      key = shiftAnalyticsDateKey(key, 1);
    } else if (granularity === "week") {
      key = shiftAnalyticsDateKey(key, 7);
    } else {
      const [year, month] = key.split("-").map(Number);
      key = `${year + Math.floor(month / 12)}-${pad((month % 12) + 1)}`;
    }
  }
  return buckets;
};

const moneyPercentChange = (current, previous) =>
  previous === 0 ? null : Number((((current - previous) * 100) / previous).toFixed(2));

const insightsFor = ({ byCategory, dayOfWeek, largestExpense, change, projection }) => {
  const insights = [];
  const biggest = [...byCategory].sort(
    (left, right) => right.amount - left.amount || left.category.localeCompare(right.category),
  )[0];
  if (biggest) {
    const label = CATEGORY_LABELS[biggest.category] ?? biggest.category;
    insights.push({
      type: "biggestCategory",
      text: `${label} is your top category at ${biggest.percent}% of spending.`,
    });
  }
  if (change.spentPercent !== null) {
    const magnitude = Math.abs(change.spentPercent);
    insights.push({
      type: "spendChange",
      text: `Spending ${change.spentPercent >= 0 ? "increased" : "decreased"} by ${magnitude}% versus the previous period.`,
    });
  }
  const busiest = [...dayOfWeek]
    .sort((left, right) => right.amount - left.amount || left.day - right.day)[0];
  if (busiest && busiest.amount > 0) {
    insights.push({
      type: "busiestWeekday",
      text: `${WEEKDAY_LABELS[busiest.day]} is your busiest spending day.`,
    });
  }
  if (largestExpense) {
    insights.push({
      type: "largestExpense",
      text: `Your largest expense share was ₹${largestExpense.amount}.`,
    });
  }
  if (projection) {
    insights.push({
      type: "projection",
      text: `At the current pace, projected monthly spending is ₹${projection.projectedSpend}.`,
    });
  }
  return insights.slice(0, 5);
};

const buildAnalytics = ({
  expenses,
  settlements,
  groupNames,
  userId,
  range,
  period,
  previousPeriod,
  granularity,
  now,
  monthlyBudgetPaise,
}) => {
  const currentExpenses = expenses.filter((expense) => {
    return expense.analyticsLocalDate >= range.from && expense.analyticsLocalDate <= range.to;
  });
  const previousExpenses = expenses.filter((expense) => {
    return (
      expense.analyticsLocalDate >= range.previousFrom
      && expense.analyticsLocalDate <= range.previousTo
    );
  });
  const hasCaller = (expense) =>
    getId(expense.paidBy) === userId
    || expense.splits.some((split) => getId(split.user) === userId);
  const currentShares = currentExpenses
    .filter(hasCaller)
    .map((expense) => ({
      expense,
      amountPaise: ownAcceptedSharePaise(expense, userId),
    }))
    .filter(({ amountPaise }) => amountPaise > 0);
  const previousShares = previousExpenses
    .filter(hasCaller)
    .map((expense) => ({
      expense,
      amountPaise: ownAcceptedSharePaise(expense, userId),
    }))
    .filter(({ amountPaise }) => amountPaise > 0);
  const spentPaise = currentShares.reduce(
    (total, { amountPaise }) => addPaise(total, amountPaise),
    0,
  );
  const previousSpentPaise = previousShares.reduce(
    (total, { amountPaise }) => addPaise(total, amountPaise),
    0,
  );
  const paidOutPaise = currentExpenses
    .filter(hasCaller)
    .reduce((total, expense) => addPaise(total, youPaidPaise(expense, userId)), 0);
  const previous = {
    spent: paiseToRupees(previousSpentPaise),
    expenseCount: previousShares.length,
  };
  const change = {
    spentDelta: signedPaiseToRupees(spentPaise - previousSpentPaise),
    spentPercent: moneyPercentChange(spentPaise, previousSpentPaise),
  };

  const categoryTotals = new Map();
  const previousCategoryTotals = new Map();
  const groupTotals = new Map();
  const seriesTotals = new Map();
  const weekdays = Array.from({ length: 7 }, (_, day) => ({ day, amountPaise: 0, count: 0 }));
  for (const { expense, amountPaise } of previousShares) {
    const category = expense.category || "other";
    previousCategoryTotals.set(
      category,
      addPaise(previousCategoryTotals.get(category) ?? 0, amountPaise),
    );
  }
  for (const { expense, amountPaise } of currentShares) {
    const category = expense.category || "other";
    const categoryTotal = categoryTotals.get(category) ?? { amountPaise: 0, count: 0 };
    categoryTotal.amountPaise = addPaise(categoryTotal.amountPaise, amountPaise);
    categoryTotal.count += 1;
    categoryTotals.set(category, categoryTotal);

    const groupId = expense.group ? getId(expense.group) : null;
    const groupKey = groupId ?? "";
    const groupTotal = groupTotals.get(groupKey) ?? {
      groupId,
      name: groupId ? groupNames.get(groupId) ?? "Group" : "Personal",
      amountPaise: 0,
      count: 0,
    };
    groupTotal.amountPaise = addPaise(groupTotal.amountPaise, amountPaise);
    groupTotal.count += 1;
    groupTotals.set(groupKey, groupTotal);

    const date = new Date(expense.date || expense.createdAt);
    const localDate = expense.analyticsLocalDate;
    const bucket = expense.analyticsBucket;
    const seriesTotal = seriesTotals.get(bucket) ?? { amountPaise: 0, count: 0 };
    seriesTotal.amountPaise = addPaise(seriesTotal.amountPaise, amountPaise);
    seriesTotal.count += 1;
    seriesTotals.set(bucket, seriesTotal);

    const localDay = toUtcDate(localDate).getUTCDay();
    const weekday = weekdays[(localDay + 6) % 7];
    weekday.amountPaise = addPaise(weekday.amountPaise, amountPaise);
    weekday.count += 1;
  }

  const byCategory = [...categoryTotals.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([category, total]) => ({
      category,
      amount: paiseToRupees(total.amountPaise),
      percent: percent(total.amountPaise, spentPaise),
      count: total.count,
      previousAmount: paiseToRupees(previousCategoryTotals.get(category) ?? 0),
    }));
  const byGroup = [...groupTotals.values()]
    .sort((left, right) => (left.groupId ?? "").localeCompare(right.groupId ?? ""))
    .map(({ groupId, name, amountPaise, count }) => ({
      groupId,
      name,
      amount: paiseToRupees(amountPaise),
      count,
    }));
  const series = makeSeriesBuckets(range.from, range.to, granularity).map((bucket) => {
    const values = seriesTotals.get(bucket) ?? { amountPaise: 0, count: 0 };
    return {
      bucket,
      label: bucket,
      amount: paiseToRupees(values.amountPaise),
      count: values.count,
    };
  });
  const dayOfWeek = weekdays.map(({ day, amountPaise, count }) => ({
    day,
    amount: paiseToRupees(amountPaise),
    count,
  }));
  const largest = [...currentShares].sort(
    (left, right) =>
      right.amountPaise - left.amountPaise
      || getId(left.expense._id).localeCompare(getId(right.expense._id)),
  )[0];
  const serializeExpense = ({ expense, amountPaise }) => ({
    id: getId(expense._id),
    description: expense.description || "Expense",
    amount: paiseToRupees(amountPaise),
    date: new Date(expense.date || expense.createdAt).toISOString(),
  });
  const largestExpense = largest ? serializeExpense(largest) : null;
  const topExpenses = [...currentShares]
    .sort(
      (left, right) =>
        right.amountPaise - left.amountPaise
        || new Date(right.expense.date || right.expense.createdAt)
          - new Date(left.expense.date || left.expense.createdAt),
    )
    .slice(0, 5)
    .map(serializeExpense);

  const acceptedSettlements = settlements.filter((settlement) => {
    const createdAt = new Date(settlement.createdAt);
    return (
      settlement.status === "accepted"
      && createdAt >= period.from
      && createdAt < period.until
    );
  });
  const paidSettlements = acceptedSettlements
    .filter((settlement) => getId(settlement.from) === userId);
  const receivedSettlements = acceptedSettlements
    .filter((settlement) => getId(settlement.to) === userId);
  const settlementsTotal = {
    paid: paiseToRupees(paidSettlements.reduce(
      (total, settlement) => addPaise(total, settlement.amountPaise),
      0,
    )),
    received: paiseToRupees(receivedSettlements.reduce(
      (total, settlement) => addPaise(total, settlement.amountPaise),
      0,
    )),
    count: acceptedSettlements.length,
  };

  let projection = null;
  let projectedSpendPaise = null;
  const currentMonthFrom = firstOfMonth(analyticsTimeZoneDateKey(now, range.tz));
  const currentMonthTo = lastOfMonth(currentMonthFrom);
  if (range.from === currentMonthFrom && range.to === currentMonthTo) {
    const currentDay = Number(analyticsTimeZoneDateKey(now, range.tz).slice(-2));
    const daysInMonth = Number(currentMonthTo.slice(-2));
    const daysElapsed = Math.min(currentDay, daysInMonth);
    projectedSpendPaise = Math.round((spentPaise / daysElapsed) * daysInMonth);
    projection = {
      daysElapsed,
      daysInMonth,
      projectedSpend: paiseToRupees(projectedSpendPaise),
      basis: "average daily spend so far",
    };
  }
  const budget = projection
    ? calculateAnalyticsBudget({
        monthlyBudgetPaise,
        spentPaise,
        projectedSpendPaise,
      })
    : null;

  const totals = {
    spent: paiseToRupees(spentPaise),
    paidOut: paiseToRupees(paidOutPaise),
    expenseCount: currentShares.length,
    averagePerDay: paiseToRupees(Math.round(spentPaise / inclusiveDays(range.from, range.to))),
    averagePerExpense: paiseToRupees(
      currentShares.length ? Math.round(spentPaise / currentShares.length) : 0,
    ),
    largestExpense,
  };
  return {
    range: {
      from: range.from,
      to: range.to,
      tz: range.tz,
      previousFrom: range.previousFrom,
      previousTo: range.previousTo,
    },
    totals,
    previous,
    change,
    byCategory,
    byGroup,
    series,
    dayOfWeek,
    topExpenses,
    settlements: settlementsTotal,
    projection,
    budget,
    insights: insightsFor({ byCategory, dayOfWeek, largestExpense, change, projection }),
  };
};

const authorizeFilters = async ({ userId, groupId, friendId }) => {
  const user = userId.toString();
  let group;
  if (groupId) {
    group = await Group.findById(groupId).select("_id name members").lean();
    if (!group || !memberEntry(group, user)) {
      throw new ApiError(403, "You are not a member of this group.");
    }
  }
  if (friendId) {
    const friendship = await Friendship.exists({
      $or: [
        { user1: user, user2: friendId },
        { user1: friendId, user2: user },
      ],
    });
    if (!friendship) throw new ApiError(403, "This user is not your friend.");
  }
  return group;
};

export const fetchAnalytics = async ({ userId, query, now = new Date() }) => {
  const user = userId.toString();
  const authorizedGroup = await authorizeFilters({
    userId: user,
    groupId: query.groupId,
    friendId: query.friendId,
  });
  const days = inclusiveDays(query.from, query.to);
  const previousTo = shiftAnalyticsDateKey(query.from, -1);
  const previousFrom = shiftAnalyticsDateKey(previousTo, -(days - 1));
  const range = {
    ...query,
    previousFrom,
    previousTo,
  };
  const period = {
    from: localDateTimeToUtc(query.from, query.tz),
    until: localDateTimeToUtc(shiftAnalyticsDateKey(query.to, 1), query.tz),
  };
  const previousPeriod = {
    from: localDateTimeToUtc(previousFrom, query.tz),
    until: localDateTimeToUtc(query.from, query.tz),
  };
  const userDocument = await User.findById(user).select("monthlyBudgetPaise").lean();
  const granularity = resolveGranularity(query.granularity, days);
  const fromDate = previousPeriod.from;
  const untilDate = period.until;
  const pipeline = buildAnalyticsExpensePipeline({
    userId: user,
    dateFrom: fromDate,
    dateTo: untilDate,
    timeZone: query.tz,
    granularity,
    groupId: query.groupId,
    friendId: query.friendId,
    category: query.category,
  });
  const [expenses, settlements] = await Promise.all([
    Expense.aggregate(pipeline),
    Settlement.find({
      status: "accepted",
      createdAt: { $gte: period.from, $lt: period.until },
      $or: [{ from: user }, { to: user }],
      ...(query.groupId ? { group: query.groupId } : {}),
      ...(query.friendId
        ? {
            $or: [
              { from: user, to: query.friendId },
              { from: query.friendId, to: user },
            ],
          }
        : {}),
    })
      .select("from to amountPaise createdAt group status")
      .lean(),
  ]);
  const groupIds = [...new Set(
    expenses.map((expense) => getId(expense.group)).filter(Boolean),
  )];
  const groupRows = groupIds.length
    ? await Group.find({ _id: { $in: groupIds } }).select("_id name").lean()
    : [];
  const groupNames = new Map(
    groupRows.map((group) => [group._id.toString(), group.name]),
  );
  if (authorizedGroup) groupNames.set(authorizedGroup._id.toString(), authorizedGroup.name);
  return buildAnalytics({
    expenses,
    settlements,
    groupNames,
    userId: user,
    range,
    period,
    previousPeriod,
    granularity,
    now,
    monthlyBudgetPaise: userDocument?.monthlyBudgetPaise ?? null,
  });
};

export const fetchAnalyticsCsv = async ({ userId, query }) => {
  const user = userId.toString();
  const authorizedGroup = await authorizeFilters({
    userId: user,
    groupId: query.groupId,
    friendId: query.friendId,
  });
  const period = {
    from: localDateTimeToUtc(query.from, query.tz),
    until: localDateTimeToUtc(shiftAnalyticsDateKey(query.to, 1), query.tz),
  };
  const pipeline = buildAnalyticsExpensePipeline({
    userId: user,
    dateFrom: period.from,
    dateTo: period.until,
    timeZone: query.tz,
    granularity: "day",
    groupId: query.groupId,
    friendId: query.friendId,
    category: query.category,
  });
  pipeline.push({ $limit: MAX_ANALYTICS_EXPORT_ROWS + 1 });
  const expenses = await Expense.aggregate(pipeline);
  if (expenses.length > MAX_ANALYTICS_EXPORT_ROWS) {
    throw new ApiError(413, "CSV export is limited to 10,000 rows.");
  }

  const groupIds = [...new Set(expenses.map((expense) => getId(expense.group)).filter(Boolean))];
  const groups = groupIds.length
    ? await Group.find({ _id: { $in: groupIds } }).select("_id name").lean()
    : [];
  const groupNames = new Map(groups.map((group) => [group._id.toString(), group.name]));
  if (authorizedGroup) groupNames.set(authorizedGroup._id.toString(), authorizedGroup.name);
  const rows = expenses
    .filter((expense) =>
      expense.analyticsLocalDate >= query.from && expense.analyticsLocalDate <= query.to)
    .map((expense) => ({
      date: expense.analyticsLocalDate,
      description: expense.description || "Expense",
      category: expense.category || "other",
      group: expense.group ? groupNames.get(getId(expense.group)) ?? "Group" : "Personal",
      myShare: paiseToCsvMoney(ownAcceptedSharePaise(expense, user)),
      paidByMe: getId(expense.paidBy) === user ? "yes" : "no",
      totalAmount: paiseToCsvMoney(expense.totalPaise),
    }));
  return serializeAnalyticsCsv(rows);
};
