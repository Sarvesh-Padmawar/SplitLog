import {
  allocateSettlementsFIFO,
  calculateFriendBalance,
  deriveExpenseStatus,
  signedPaiseToRupees,
  signedRupeesToPaise,
} from "../../utils/balanceUtils.js";
import { add, subtract } from "../../utils/money.js";
import { paiseToRupees } from "../../modules/expenses/expenseMoney.js";

const idOf = (value) => (value?._id ?? value).toString();

export const referenceCalculateNetBalances = (
  me,
  friendships,
  expenses,
  settlements,
) =>
  friendships.map((friendship) => {
    const friend = idOf(friendship.user1) === me
      ? friendship.user2
      : friendship.user1;
    const friendId = idOf(friend);
    const friendExpenses = expenses.filter((expense) => {
      const payerId = idOf(expense.paidBy);
      const hasMe = expense.splits.some((split) => idOf(split.user) === me);
      const hasFriend = expense.splits.some(
        (split) => idOf(split.user) === friendId,
      );
      return (payerId === me && hasFriend) || (payerId === friendId && hasMe);
    });
    const friendSettlements = settlements.filter((settlement) => {
      const fromId = idOf(settlement.from);
      const toId = idOf(settlement.to);
      return (
        (fromId === me && toId === friendId)
        || (fromId === friendId && toId === me)
      );
    });
    const { youOwe, theyOwe, netBalance } = calculateFriendBalance(
      me,
      friendId,
      friendExpenses,
      friendSettlements,
    );
    let pendingExpenses = 0;
    friendExpenses.forEach((expense) => {
      const paidByMe = idOf(expense.paidBy) === me;
      expense.splits.forEach((split) => {
        const splitUserId = idOf(split.user);
        if (
          split.status === "pending"
          && ((paidByMe && splitUserId === friendId)
            || (!paidByMe && splitUserId === me))
        ) {
          pendingExpenses += 1;
        }
      });
    });
    return { friend, youOwe, theyOwe, netBalance, pendingExpenses };
  });

export const referenceCalculateDashboardSummary = (
  me,
  expenses,
  settlements,
  monthStart,
) => {
  let youOwePaise = 0;
  let youGetPaise = 0;
  let thisMonthPaise = 0;
  let youPaidPaise = 0;
  const friendIds = new Set();

  expenses.forEach((expense) => {
    const payerId = idOf(expense.paidBy);
    if (payerId !== me) friendIds.add(payerId);
    expense.splits.forEach((split) => {
      const splitUserId = idOf(split.user);
      if (splitUserId !== me) friendIds.add(splitUserId);
    });
  });
  settlements.forEach((settlement) => {
    const fromId = idOf(settlement.from);
    const toId = idOf(settlement.to);
    if (fromId !== me) friendIds.add(fromId);
    if (toId !== me) friendIds.add(toId);
  });

  friendIds.forEach((friendId) => {
    const friendExpenses = expenses.filter((expense) => {
      const payerId = idOf(expense.paidBy);
      const hasMe = expense.splits.some((split) => idOf(split.user) === me);
      const hasFriend = expense.splits.some(
        (split) => idOf(split.user) === friendId,
      );
      return (payerId === me && hasFriend) || (payerId === friendId && hasMe);
    });
    const friendSettlements = settlements.filter((settlement) => {
      const fromId = idOf(settlement.from);
      const toId = idOf(settlement.to);
      return (
        (fromId === me && toId === friendId)
        || (fromId === friendId && toId === me)
      );
    });
    const { netBalance } = calculateFriendBalance(
      me,
      friendId,
      friendExpenses,
      friendSettlements,
    );
    const netBalancePaise = signedRupeesToPaise(netBalance);
    if (netBalancePaise > 0) {
      youGetPaise = add(youGetPaise, netBalancePaise);
    } else if (netBalancePaise < 0) {
      youOwePaise = add(youOwePaise, -netBalancePaise);
    }
  });

  expenses.forEach((expense) => {
    const paidByMe = idOf(expense.paidBy) === me;
    const isThisMonth = new Date(expense.date || expense.createdAt) >= monthStart;
    const isSelfExpense = expense.splits.length === 1
      && idOf(expense.splits[0].user) === me;
    const mySplit = expense.splits.find((split) => idOf(split.user) === me);
    const allFriendSplitsRejectedOrPending = !isSelfExpense
      && paidByMe
      && expense.splits
        .filter((split) => idOf(split.user) !== me)
        .every((split) => ["rejected", "pending"].includes(split.status));

    if (isThisMonth) {
      if (isSelfExpense) {
        thisMonthPaise = add(thisMonthPaise, expense.totalPaise);
      } else if (paidByMe) {
        thisMonthPaise = add(thisMonthPaise, mySplit ? mySplit.amountPaise : 0);
      } else if (mySplit?.status === "accepted") {
        thisMonthPaise = add(thisMonthPaise, mySplit.amountPaise);
      }

      if (paidByMe && (isSelfExpense || !allFriendSplitsRejectedOrPending)) {
        youPaidPaise = add(youPaidPaise, expense.totalPaise);
      }
    }
  });

  return {
    netBalance: signedPaiseToRupees(subtract(youGetPaise, youOwePaise)),
    youOwe: paiseToRupees(youOwePaise),
    youGet: paiseToRupees(youGetPaise),
    thisMonth: paiseToRupees(thisMonthPaise),
    youPaid: paiseToRupees(youPaidPaise),
  };
};

export const referenceBuildRecentTransactions = (me, expenses, settlements) => {
  const fifoCache = {};
  const getFifoAllocation = (friendId) => {
    if (fifoCache[friendId]) return fifoCache[friendId];

    const friendExpenses = expenses.filter((expense) => {
      const payerId = idOf(expense.paidBy);
      const hasMe = expense.splits.some((split) => idOf(split.user) === me);
      const hasFriend = expense.splits.some(
        (split) => idOf(split.user) === friendId,
      );
      return (payerId === me && hasFriend) || (payerId === friendId && hasMe);
    });
    const friendSettlements = settlements.filter((settlement) => {
      const fromId = idOf(settlement.from);
      const toId = idOf(settlement.to);
      return (
        (fromId === me && toId === friendId)
        || (fromId === friendId && toId === me)
      );
    });
    fifoCache[friendId] = allocateSettlementsFIFO(
      me,
      friendId,
      friendExpenses,
      friendSettlements,
    );
    return fifoCache[friendId];
  };

  const transactions = expenses.map((expense) => {
    const paidByMe = idOf(expense.paidBy) === me;
    const expenseId = idOf(expense._id);
    const userIdOfSplit = (split) => (split?.user ? idOf(split.user) : null);
    const isSelfExpense = expense.splits.length === 1
      && userIdOfSplit(expense.splits[0]) === me;
    let mySharePaise = 0;

    if (isSelfExpense) {
      mySharePaise = 0;
    } else if (paidByMe) {
      let totalOthersRemainingPaise = 0;
      expense.splits.forEach((split) => {
        const splitUserId = userIdOfSplit(split);
        if (splitUserId === me || split.status !== "accepted") return;
        const allocation = getFifoAllocation(splitUserId)[expenseId];
        totalOthersRemainingPaise = add(
          totalOthersRemainingPaise,
          allocation ? allocation.remainingAmountPaise : split.amountPaise,
        );
      });
      mySharePaise = totalOthersRemainingPaise;
    } else {
      const payerId = idOf(expense.paidBy);
      const allocation = getFifoAllocation(payerId)[expenseId];
      const mySplit = expense.splits.find(
        (split) => userIdOfSplit(split) === me,
      );
      const remainingDebtPaise = allocation
        ? allocation.remainingAmountPaise
        : mySplit?.status === "accepted" ? mySplit.amountPaise : 0;
      mySharePaise = -remainingDebtPaise;
    }

    let originalLentPaise = 0;
    let originalOwedPaise = 0;
    if (!isSelfExpense) {
      if (paidByMe) {
        originalLentPaise = expense.splits.reduce((total, split) => (
          userIdOfSplit(split) === me || split.status !== "accepted"
            ? total
            : add(total, split.amountPaise)
        ), 0);
      } else {
        const mySplit = expense.splits.find(
          (split) => userIdOfSplit(split) === me,
        );
        originalOwedPaise = mySplit?.status === "accepted"
          ? mySplit.amountPaise
          : 0;
      }
    }

    const allocationsByFriend = {};
    if (paidByMe) {
      expense.splits.forEach((split) => {
        const friendId = userIdOfSplit(split);
        if (friendId === me || split.status !== "accepted") return;
        allocationsByFriend[friendId] = getFifoAllocation(friendId)[expenseId]
          || {
            paidAmountPaise: 0,
            remainingAmountPaise: split.amountPaise,
            status: "open",
          };
      });
    } else {
      const payerId = idOf(expense.paidBy);
      const mySplit = expense.splits.find(
        (split) => userIdOfSplit(split) === me,
      );
      if (mySplit?.status === "accepted") {
        allocationsByFriend[me] = getFifoAllocation(payerId)[expenseId] || {
          paidAmountPaise: 0,
          remainingAmountPaise: mySplit.amountPaise,
          status: "open",
        };
      }
    }

    const { status, acceptedCount, totalFriends, settledFriends } =
      deriveExpenseStatus(me, expense, allocationsByFriend);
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
  transactions.sort((left, right) => right.rawTimestamp - left.rawTimestamp);
  return transactions.slice(0, 10);
};
