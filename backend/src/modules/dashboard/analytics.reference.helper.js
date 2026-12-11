const CATEGORY_LABELS = {
  food: "Food",
  travel: "Travel",
  rent: "Rent",
  shopping: "Shopping",
  other: "Other",
};

const DAY_LABELS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const pad = (value) => String(value).padStart(2, "0");
const dateKey = (date) =>
  `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
const getId = (value) => (value?._id ?? value)?.toString();
const inRange = (date, from, to) => date >= from && date <= to;
const roundedPercent = (amount, total) =>
  total === 0 ? 0 : Number(((amount * 100) / total).toFixed(2));
const rupees = (paise) => Number((paise / 100).toFixed(2));
const sum = (values) => values.reduce((total, value) => total + value, 0);

const dateFromKey = (key) => new Date(`${key}T00:00:00.000Z`);
const dateEndOfKey = (key) => new Date(dateFromKey(shiftDate(key, 1)).getTime() - 1);
const dayCount = (from, to) =>
  Math.round((dateFromKey(to) - dateFromKey(from)) / 86400000) + 1;
const shiftDate = (key, days) => {
  const date = dateFromKey(key);
  date.setUTCDate(date.getUTCDate() + days);
  return dateKey(date);
};
const mondayKey = (key) => {
  const date = dateFromKey(key);
  return shiftDate(key, -((date.getUTCDay() + 6) % 7));
};

const ownShare = (expense, userId) => {
  const split = expense.splits.find((entry) => getId(entry.user) === userId);
  return split?.status === "accepted" ? split.amountPaise : 0;
};

const paidOutPaise = (expense, userId) => {
  if (getId(expense.paidBy) !== userId) return 0;
  const selfExpense =
    expense.splits.length === 1 && getId(expense.splits[0].user) === userId;
  const otherSplits = expense.splits.filter((split) => getId(split.user) !== userId);
  const allOtherSplitsPendingOrRejected = otherSplits.every(
    (split) => split.status === "pending" || split.status === "rejected",
  );
  return selfExpense || !allOtherSplitsPendingOrRejected ? expense.totalPaise : 0;
};

const compactEntries = (map, keyName) =>
  [...map.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => ({ [keyName]: key, ...value }));

export const analyticsReference = ({
  userId,
  expenses,
  settlements = [],
  groups = [],
  from = "2026-03-01",
  to = "2026-03-31",
  tz = "UTC",
  granularity = "day",
}) => {
  const fromDate = dateFromKey(from);
  const toDate = dateEndOfKey(to);
  const countDays = dayCount(from, to);
  const previousTo = shiftDate(from, -1);
  const previousFrom = shiftDate(previousTo, -(countDays - 1));
  const previousStart = dateFromKey(previousFrom);
  const previousEnd = dateEndOfKey(previousTo);
  const active = expenses.filter((expense) => !expense.deletedAt);
  const filtered = active.filter((expense) => {
    const date = new Date(expense.date || expense.createdAt);
    return (
      inRange(date, fromDate, toDate)
      || inRange(date, previousStart, previousEnd)
    );
  });
  const matches = (expense, start, end) => {
    const date = new Date(expense.date || expense.createdAt);
    return inRange(date, start, end);
  };
  const currentExpenses = filtered.filter((expense) => matches(expense, fromDate, toDate));
  const previousExpenses = filtered.filter((expense) =>
    matches(expense, previousStart, previousEnd),
  );
  const eligible = (expense) =>
    getId(expense.paidBy) === userId
    || expense.splits.some((split) => getId(split.user) === userId);
  const currentShares = currentExpenses
    .filter(eligible)
    .map((expense) => ({ expense, amount: ownShare(expense, userId) }))
    .filter(({ amount }) => amount > 0);
  const previousShares = previousExpenses
    .filter(eligible)
    .map((expense) => ownShare(expense, userId))
    .filter((amount) => amount > 0);
  const spentPaise = sum(currentShares.map(({ amount }) => amount));
  const previousSpentPaise = sum(previousShares);
  const paidOut = sum(
    currentExpenses.filter(eligible).map((expense) => paidOutPaise(expense, userId)),
  );

  const byCategoryMap = new Map();
  const byGroupMap = new Map();
  const seriesMap = new Map();
  const weekdayAmounts = Array.from({ length: 7 }, () => ({ amount: 0, count: 0 }));
  const groupNames = new Map(groups.map((group) => [getId(group._id), group.name]));
  for (const { expense, amount } of currentShares) {
    const category = expense.category || "other";
    const categoryEntry = byCategoryMap.get(category) ?? { amount: 0, count: 0 };
    categoryEntry.amount += amount;
    categoryEntry.count += 1;
    byCategoryMap.set(category, categoryEntry);

    const groupId = expense.group ? getId(expense.group) : null;
    const groupKey = groupId ?? "";
    const groupEntry = byGroupMap.get(groupKey) ?? {
      groupId,
      name: groupId ? groupNames.get(groupId) ?? "Group" : "Personal",
      amount: 0,
      count: 0,
    };
    groupEntry.amount += amount;
    groupEntry.count += 1;
    byGroupMap.set(groupKey, groupEntry);

    const localDate = dateKey(new Date(expense.date || expense.createdAt));
    const bucket = granularity === "week" ? mondayKey(localDate) : localDate;
    const seriesEntry = seriesMap.get(bucket) ?? { amount: 0, count: 0 };
    seriesEntry.amount += amount;
    seriesEntry.count += 1;
    seriesMap.set(bucket, seriesEntry);

    const weekday = (dateFromKey(localDate).getUTCDay() + 6) % 7;
    weekdayAmounts[weekday].amount += amount;
    weekdayAmounts[weekday].count += 1;
  }

  let seriesBuckets = [];
  if (granularity === "day") {
    for (let day = 0; day < countDays; day += 1) {
      const bucket = shiftDate(from, day);
      seriesBuckets.push({ bucket, label: bucket, ...(seriesMap.get(bucket) ?? { amount: 0, count: 0 }) });
    }
  } else if (granularity === "week") {
    let bucket = mondayKey(from);
    const finalBucket = mondayKey(to);
    while (bucket <= finalBucket) {
      seriesBuckets.push({ bucket, label: bucket, ...(seriesMap.get(bucket) ?? { amount: 0, count: 0 }) });
      bucket = shiftDate(bucket, 7);
    }
  }

  const byCategory = compactEntries(byCategoryMap, "category").map((entry) => ({
    ...entry,
    amount: rupees(entry.amount),
    percent: roundedPercent(entry.amount, spentPaise),
    previousAmount: rupees(sum(
      previousExpenses
        .filter((expense) => (expense.category || "other") === entry.category)
        .map((expense) => ownShare(expense, userId)),
    )),
  }));
  const byGroup = [...byGroupMap.values()]
    .sort((left, right) => (left.groupId ?? "").localeCompare(right.groupId ?? ""))
    .map((entry) => ({ ...entry, amount: rupees(entry.amount) }));
  const series = seriesBuckets.map((entry) => ({
    ...entry,
    amount: rupees(entry.amount),
  }));
  const dayOfWeek = weekdayAmounts.map((entry, day) => ({
    day,
    amount: rupees(entry.amount),
    count: entry.count,
  }));

  const previousMonthAmount = new Map();
  for (const expense of previousExpenses) {
    const amount = ownShare(expense, userId);
    if (amount > 0) {
      const category = expense.category || "other";
      previousMonthAmount.set(category, (previousMonthAmount.get(category) ?? 0) + amount);
    }
  }
  const largest = [...currentShares].sort((left, right) =>
    right.amount - left.amount
    || getId(left.expense._id).localeCompare(getId(right.expense._id)),
  )[0];
  const topExpenses = [...currentShares]
    .sort((left, right) =>
      right.amount - left.amount
      || new Date(right.expense.date || right.expense.createdAt)
        - new Date(left.expense.date || left.expense.createdAt),
    )
    .slice(0, 5)
    .map(({ expense, amount }) => ({
      id: getId(expense._id),
      description: expense.description || "Expense",
      amount: rupees(amount),
      date: new Date(expense.date || expense.createdAt).toISOString(),
    }));

  const currentSettlements = settlements.filter((settlement) =>
    settlement.status === "accepted"
    && inRange(new Date(settlement.createdAt), fromDate, toDate)
    && (getId(settlement.from) === userId || getId(settlement.to) === userId),
  );
  const paidSettlements = currentSettlements.filter(
    (settlement) => getId(settlement.from) === userId,
  );
  const receivedSettlements = currentSettlements.filter(
    (settlement) => getId(settlement.to) === userId,
  );

  const insights = [];
  const biggestCategory = [...byCategory].sort(
    (left, right) => right.amount - left.amount,
  )[0];
  if (biggestCategory) {
    insights.push({
      type: "biggestCategory",
      text: `${CATEGORY_LABELS[biggestCategory.category] ?? biggestCategory.category} is your top category at ${biggestCategory.percent}% of spending.`,
    });
  }
  if (previousSpentPaise > 0) {
    const percent = Number(
      (((spentPaise - previousSpentPaise) * 100) / previousSpentPaise).toFixed(2),
    );
    insights.push({
      type: "spendChange",
      text: `Spending ${percent >= 0 ? "increased" : "decreased"} by ${Math.abs(percent)}% versus the previous period.`,
    });
  }
  const busiest = [...dayOfWeek].sort(
    (left, right) => right.amount - left.amount || left.day - right.day,
  )[0];
  if (busiest && busiest.amount > 0) {
    insights.push({
      type: "busiestWeekday",
      text: `${DAY_LABELS[busiest.day]} is your busiest spending day.`,
    });
  }
  if (largest) {
    insights.push({
      type: "largestExpense",
      text: `Your largest expense share was ₹${rupees(largest.amount)}.`,
    });
  }

  return {
    range: { from, to, tz, previousFrom, previousTo },
    totals: {
      spent: rupees(spentPaise),
      paidOut: rupees(paidOut),
      expenseCount: currentShares.length,
      averagePerDay: rupees(Math.round(spentPaise / countDays)),
      averagePerExpense: rupees(
        currentShares.length ? Math.round(spentPaise / currentShares.length) : 0,
      ),
      largestExpense: largest
        ? {
            id: getId(largest.expense._id),
            description: largest.expense.description || "Expense",
            amount: rupees(largest.amount),
            date: new Date(largest.expense.date || largest.expense.createdAt).toISOString(),
          }
        : null,
    },
    previous: {
      spent: rupees(previousSpentPaise),
      expenseCount: previousShares.length,
    },
    change: {
      spentDelta: rupees(spentPaise - previousSpentPaise),
      spentPercent: previousSpentPaise === 0
        ? null
        : Number((((spentPaise - previousSpentPaise) * 100) / previousSpentPaise).toFixed(2)),
    },
    byCategory,
    byGroup,
    series,
    dayOfWeek,
    topExpenses,
    settlements: {
      paid: rupees(sum(paidSettlements.map((settlement) => settlement.amountPaise))),
      received: rupees(sum(receivedSettlements.map((settlement) => settlement.amountPaise))),
      count: currentSettlements.length,
    },
    projection: null,
    budget: null,
    insights: insights.slice(0, 5),
  };
};
