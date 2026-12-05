import Expense from "../../models/Expense.model.js";
import Friendship from "../../models/Friendship.model.js";
import Settlement from "../../models/Settlement.model.js";
import {
  calculateDashboardSummary,
  calculateNetBalances,
  deriveExpenseStatus,
  allocateSettlementsFIFO,
  signedPaiseToRupees,
  signedRupeesToPaise,
  groupLedgerRecordsByCounterparty,
  getId,
} from "../../utils/balanceUtils.js";
import { add } from "../../utils/money.js";
import { paiseToRupees } from "../expenses/expenseMoney.js";
import User from "../../models/User.model.js";
import { activeExpenseFilter } from "../../utils/expenseRevisions.js";
/**
 * Compiles aggregated dashboard summary values.
 */
export const fetchDashboardSummary = async ({ userId }) => {
  const me = userId.toString();

  // Fetch accepted settlements involving user
  const settlements = await Settlement.find({
    status: "accepted",
    $or: [{ from: me }, { to: me }],
  });

  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);

  // Fetch expenses involving user
  const expenses = await Expense.find(activeExpenseFilter({
    $or: [
      { paidBy: me },
      { splits: { $elemMatch: { user: me } } },
    ],
  }))
    .select("_id paidBy splits totalPaise date createdAt")
    .lean();

  const summary = calculateDashboardSummary(
    me,
    expenses,
    settlements,
    monthStart
  );

  return summary;
};

/**
 * Retrieves recent transactions after building shared ledger indexes once.
 */
export const fetchRecentTransactions = async ({ userId }) => {
  const me = userId.toString();

  const expenses = await Expense.find(activeExpenseFilter({
    $or: [
      { paidBy: me },
      { splits: { $elemMatch: { user: me } } },
    ],
  }))
    .select("_id paidBy splits date createdAt description category totalPaise")
    .populate("paidBy", "name _id")
    .lean();

  const allSettlements = await Settlement.find({
    status: "accepted",
    $or: [{ from: me }, { to: me }],
  });

  const ledgerByCounterparty = groupLedgerRecordsByCounterparty(
    me,
    expenses,
    allSettlements,
  );
  const fifoCache = new Map();
  const getFifoAllocation = (friendId) => {
    if (!fifoCache.has(friendId)) {
      const records = ledgerByCounterparty.get(friendId);
      fifoCache.set(
        friendId,
        allocateSettlementsFIFO(
          me,
          friendId,
          records?.expenses || [],
          records?.settlements || [],
        ),
      );
    }
    return fifoCache.get(friendId);
  };

  const latestExpenses = expenses
    .slice()
    .sort((left, right) =>
      new Date(right.date || right.createdAt)
        - new Date(left.date || left.createdAt),
    )
    .slice(0, 10);

  const transactions = latestExpenses.map((expense) => {
    const paidByMe = expense.paidBy?._id?.toString() === me;
    const eid = expense._id.toString();

    const uid = (s) => {
      if (!s || !s.user) return null;
      return s.user._id ? s.user._id.toString() : s.user.toString();
    };

    // Self-expense check
    const isSelfExpense =
      expense.splits.length === 1 && uid(expense.splits[0]) === me;

    let mySharePaise = 0;

    if (isSelfExpense) {
      mySharePaise = 0;
    } else if (paidByMe) {
      let totalOthersRemainingPaise = 0;
      expense.splits.forEach((split) => {
        const splitUserId = uid(split);
        if (splitUserId === me) return;
        if (split.status !== "accepted") return;

        const allocationMap = getFifoAllocation(splitUserId);
        const allocation = allocationMap[eid];
        if (allocation) {
          totalOthersRemainingPaise = add(
            totalOthersRemainingPaise,
            allocation.remainingAmountPaise,
          );
        } else {
          totalOthersRemainingPaise = add(
            totalOthersRemainingPaise,
            split.amountPaise,
          );
        }
      });
      mySharePaise = totalOthersRemainingPaise;
    } else {
      const payerId = expense.paidBy?._id ? expense.paidBy._id.toString() : expense.paidBy.toString();
      const allocationMap = getFifoAllocation(payerId);
      const allocation = allocationMap[eid];
      let remainingDebtPaise = 0;
      if (allocation) {
        remainingDebtPaise = allocation.remainingAmountPaise;
      } else {
        const mySplit = expense.splits.find((s) => uid(s) === me);
        remainingDebtPaise =
          mySplit && mySplit.status === "accepted"
            ? mySplit.amountPaise
            : 0;
      }
      mySharePaise = -remainingDebtPaise;
    }

    let originalLentPaise = 0;
    let originalOwedPaise = 0;

    if (!isSelfExpense) {
      if (paidByMe) {
        originalLentPaise = expense.splits.reduce((total, split) => {
          const splitUserId = uid(split);
          if (splitUserId === me) return total;
          if (split.status !== "accepted") return total;
          return add(total, split.amountPaise);
        }, 0);
      } else {
        const mySplit = expense.splits.find((s) => uid(s) === me);
        originalOwedPaise =
          mySplit && mySplit.status === "accepted"
            ? mySplit.amountPaise
            : 0;
      }
    }

    // Build actual settlement allocations for this expense.
    const allocationsByFriend = {};

    if (paidByMe) {
      expense.splits.forEach((split) => {
        const friendId = uid(split);

        if (friendId === me || split.status !== "accepted") return;

        const allocationMap = getFifoAllocation(friendId);
        allocationsByFriend[friendId] = allocationMap[eid] || {
          paidAmountPaise: 0,
          remainingAmountPaise: split.amountPaise,
          status: "open",
        };
      });
    } else {
      const payerId = expense.paidBy?._id
        ? expense.paidBy._id.toString()
        : expense.paidBy.toString();

      const mySplit = expense.splits.find((split) => uid(split) === me);

      if (mySplit?.status === "accepted") {
        const allocationMap = getFifoAllocation(payerId);

        allocationsByFriend[me] = allocationMap[eid] || {
          paidAmountPaise: 0,
          remainingAmountPaise: mySplit.amountPaise,
          status: "open",
        };
      }
    }

    const {
      status,
      acceptedCount,
      totalFriends,
      settledFriends,
    } = deriveExpenseStatus(me, expense, allocationsByFriend);
    const date = new Date(expense.date || expense.createdAt);

    return {
      id: expense._id,
      title: expense.description || "Expense",
      paidBy: paidByMe ? "You" : (expense.paidBy?.name || "Unknown"),
      date: date.toLocaleDateString("en-IN", { day: "numeric", month: "short" }),
      time: date.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }),
      rawTimestamp: date.getTime(),
      category: expense.category || "other",
      total: paiseToRupees(expense.totalPaise),
      myShare: signedPaiseToRupees(mySharePaise),
      originalLent: paiseToRupees(originalLentPaise),
      originalOwed: paiseToRupees(originalOwedPaise),
      status,
      isSelfExpense,
      acceptedCount,
      totalFriends,
      settledFriends,
    };
  });

  // Sort by reliable raw timestamp descending
  transactions.sort((a, b) => b.rawTimestamp - a.rawTimestamp);

  return transactions.slice(0, 10);
};

/**
 * Fetches the top 5 friend balances.
 */
export const fetchFriendBalances = async ({ userId }) => {
  const me = userId.toString();

  const friendshipRecords = await Friendship.find({
    $or: [{ user1: me }, { user2: me }],
  })
    .select("user1 user2")
    .lean();

  if (friendshipRecords.length === 0) return [];

  const friendIds = friendshipRecords.map((friendship) =>
    getId(getId(friendship.user1) === me ? friendship.user2 : friendship.user1),
  );

  const [profiles, expenses, settlements] = await Promise.all([
    User.find({ _id: { $in: friendIds } })
      .select("_id name username avatar")
      .lean(),
    Expense.find(activeExpenseFilter({
      $or: [
        { paidBy: me },
        { splits: { $elemMatch: { user: me } } },
      ],
    }))
      .select("_id paidBy splits.user splits.amountPaise splits.status")
      .lean(),
    Settlement.find({
      status: "accepted",
      $or: [{ from: me }, { to: me }],
    })
      .select("from to status amountPaise expenses allocations.expense allocations.amountPaise")
      .lean(),
  ]);

  const profileById = new Map(
    profiles.map((profile) => [getId(profile), profile]),
  );
  const friendships = friendshipRecords.map((friendship) => {
    const resolveMember = (memberId) => {
      if (getId(memberId) === me) return { _id: getId(memberId) };
      const profile = profileById.get(getId(memberId));
      if (!profile) {
        throw new Error(`Missing user profile for friendship member ${getId(memberId)}`);
      }
      return profile;
    };
    return {
      user1: resolveMember(friendship.user1),
      user2: resolveMember(friendship.user2),
    };
  });

  const ledger = calculateNetBalances(me, friendships, expenses, settlements);

  const balances = ledger
    .map(({ friend, netBalance }) => ({
      id: friend._id,
      name: friend.name,
      username: friend.username,
      avatar: friend.avatar,
      balance: netBalance,
    }))
    .filter((b) => b.balance !== 0);

  const balanceMagnitudePaise = (balance) => {
    const balancePaise = signedRupeesToPaise(balance);
    return balancePaise < 0 ? -balancePaise : balancePaise;
  };
  balances.sort(
    (a, b) =>
      balanceMagnitudePaise(b.balance) - balanceMagnitudePaise(a.balance),
  );

  return balances.slice(0, 5);
};

/**
 * Generates 30-day daily trend and category aggregates for charts.
 */
export const fetchChartData = async ({ userId }) => {
  const me = userId.toString();

  const thirtyDaysAgo = new Date();
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

  const expenses = await Expense.find(activeExpenseFilter({
    date: { $gte: thirtyDaysAgo },
    $or: [
      { paidBy: me },
      { splits: { $elemMatch: { user: me } } },
    ],
  })).populate("paidBy", "_id");

  const trendMap = {};
  const CATEGORY_COLORS = {
    food: "#10b981",
    travel: "#3b82f6",
    rent: "#f59e0b",
    shopping: "#ec4899",
    other: "#6b7280",
  };
  const categoryMap = {};

  expenses.forEach((expense) => {
    const paidByMe = expense.paidBy._id.toString() === me;

    const isSelfExpense =
      expense.splits.length === 1 &&
      expense.splits[0].user.toString() === me;

    const allFriendSplitsRejectedOrPending =
      !isSelfExpense &&
      paidByMe &&
      expense.splits
        .filter((s) => s.user.toString() !== me)
        .every((s) => s.status === "rejected" || s.status === "pending");

    if (allFriendSplitsRejectedOrPending) return;

    const mySplit = expense.splits.find((s) => s.user.toString() === me);

    let myAmount = 0;
    if (mySplit && mySplit.status === "accepted") {
      myAmount = mySplit.amountPaise;
    }

    if (myAmount === 0) return;

    const d = new Date(expense.date || expense.createdAt);
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    const key = `${year}-${month}-${day}`;

    trendMap[key] = add(trendMap[key] || 0, myAmount);

    const cat = expense.category || "other";
    categoryMap[cat] = add(categoryMap[cat] || 0, myAmount);
  });

  const trendEntries = Object.entries(trendMap).sort(
    ([a], [b]) => new Date(a) - new Date(b)
  );
  const trend = trendEntries.map(([dateStr, amount]) => {
    const d = new Date(dateStr);
    const formattedDate = d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
    return {
      date: formattedDate,
      amount: paiseToRupees(amount),
    };
  });

  const categories = Object.entries(categoryMap).map(([name, value]) => ({
    name: name.charAt(0).toUpperCase() + name.slice(1),
    value: paiseToRupees(value),
    color: CATEGORY_COLORS[name] || CATEGORY_COLORS.other,
  }));

  trend.sort((a, b) => new Date(a.date) - new Date(b.date));

  return { trend, categories };
};
