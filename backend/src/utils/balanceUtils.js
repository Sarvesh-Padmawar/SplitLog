import { add, subtract } from "./money.js";
import {
  paiseToRupees,
  rupeesToPaise,
} from "../modules/expenses/expenseMoney.js";

/**
 * Centralized Balance Utilities
 * Provides pure, predictable functions to calculate balances, settlements, and dashboard summaries.
 * Serves as the single source of truth across all controllers.
 * Implements a standard double-entry ledger abstraction with a FIFO (First-In, First-Out)
 * chronological settlement allocation engine for partial settlement tracking.
 */

/**
 * Checks and asserts strict accounting invariants for a normalized ledger state.
 * Throws errors if any inconsistencies (like simultaneous owe and receive states) are found.
 *
 * @param {number} youOwe - My debt to a friend
 * @param {number} theyOwe - Friend's debt to me
 * @param {number} netBalance - Final normalized net balance
 */
export const assertLedgerInvariants = (
  youOwePaise,
  theyOwePaise,
  netBalancePaise,
) => {
  // Invariant 1: No negative double states (cannot owe and receive from same friend simultaneously after normalization)
  if (youOwePaise > 0 && theyOwePaise > 0) {
    throw new Error(`Ledger Invariant Violation: Negative double-state! User simultaneously owes (${youOwePaise}) and is owed (${theyOwePaise}) paise by the same friend!`);
  }
  const expectedBalancePaise = subtract(theyOwePaise, youOwePaise);
  if (netBalancePaise !== expectedBalancePaise) {
    throw new Error(`Ledger Invariant Violation: Mathematical asymmetry! netBalance (${netBalancePaise}) !== theyOwe - youOwe (${expectedBalancePaise}) paise`);
  }
};

export const signedPaiseToRupees = (amountPaise) =>
  amountPaise < 0
    ? -paiseToRupees(-amountPaise)
    : paiseToRupees(amountPaise);

export const signedRupeesToPaise = (amount) =>
  amount < 0
    ? -rupeesToPaise(String(-amount))
    : rupeesToPaise(String(amount));

/**
 * Filters out orphan/deleted-expense settlements to prevent leakage into active calculations.
 * In SplitLog, settlements are always linked to specific expenses.
 * If all linked expenses are deleted, the settlement is an orphan and is safely excluded.
 *
 * @param {Array} settlements - All accepted settlements between two users
 * @param {Array} expenses - All shared expenses between two users
 * @returns {Array} - Active, non-orphan settlements
 */




/**
 * Safely extracts an ID from either a populated document or an ObjectId.
 */
export const getId = (value) => {
  if (!value) return null;
  return (value._id || value).toString();
};

/**
 * Returns the expense IDs explicitly linked to a settlement.
 * Supports both the new allocations structure and legacy expenses array.
 */
export const getSettlementExpenseIds = (settlement) => {
  const allocationIds = (settlement.allocations || [])
    .map((allocation) => getId(allocation.expense))
    .filter(Boolean);

  if (allocationIds.length > 0) {
    return allocationIds;
  }

  // Backward compatibility with older settlements.
  return (settlement.expenses || [])
    .map(getId)
    .filter(Boolean);
};

/**
 * Returns the explicit amount allocated to a particular expense.
 * Returns null when the settlement has no explicit allocations.
 */
export const getExplicitExpenseAllocation = (settlement, expenseId) => {
  if (!Array.isArray(settlement.allocations)) return null;

  const allocation = settlement.allocations.find(
    (item) => getId(item.expense) === getId(expenseId)
  );

  return allocation ? allocation.amountPaise : 0;
};




export const filterActiveSettlements = (settlements, expenses) => {
  const activeExpenseIds = new Set(
    expenses.map((expense) => getId(expense._id))
  );

  return settlements.filter((settlement) => {
    if (settlement.status !== "accepted") return false;

    const linkedExpenseIds = getSettlementExpenseIds(settlement);

    return linkedExpenseIds.some((id) => activeExpenseIds.has(id));
  });
};

/**
 * Builds a Set of expense IDs that are part of fully accepted settlements.
 * Provided for backward-compatibility with other parts of the application.
 *
 * @param {Array} settlements - List of settlement objects
 * @returns {Set<string>} - Set of stringified expense IDs
 */
export const buildSettledExpenseIds = (settlements) => {
  const settledIds = new Set();
  settlements.forEach((s) => {
    if (s.status === "accepted") {
      (s.expenses || []).forEach((e) => {
        settledIds.add(e._id ? e._id.toString() : e.toString());
      });
    }
  });
  return settledIds;
};

/**
 * Calculates exact outstanding balance between two specific friends based on their
 * accepted expenses and accepted settlements.
 * Uses a mathematically robust, symmetric, uncapped subtraction ledger offset:
 *
 * WHY CAPPED SUBTRACTION WAS MATHEMATICALLY INCORRECT:
 * Previously, the code capped owe-directions at 0 *before* offset:
 *   youOwe = Math.max(0, expenseYouOwe - settledByMe);
 *   theyOwe = Math.max(0, expenseTheyOwe - settledByFriend);
 * In asymmetric credit/overpayment scenarios (e.g. paying off a deleted expense settlement),
 * if a user paid a settlement but had no active debt, expenseYouOwe was 0.
 * Thus, youOwe evaluated to Math.max(0, 0 - 144.67) = 0, completely discarding their
 * settlement and losing their overpayment, causing mathematical asymmetry across friends.
 *
 * CORRECTED SYMMETRIC FORMULA:
 * We offset the gross active debts and gross active settlements in a single uncapped subtraction:
 *   Net Balance = (GrossTheyOwe - SettledByFriend) - (GrossYouOwe - SettledByMe)
 * With a zero-expense safeguard to completely prevent phantom balances when no active expenses exist.
 *
 * @param {string} me - Current user ID string
 * @param {string} friendId - Target friend ID string
 * @param {Array} expenses - Shared expenses involving both users
 * @param {Array} settlements - Settlements between both users
 * @returns {Object} - { youOwe, theyOwe, netBalance }
 */
export const calculateFriendBalance = (me, friendId, expenses, settlements) => {
  let expenseTheyOwePaise = 0;
  let expenseYouOwePaise = 0;

  // 1 Sum accepted splits from expenses
  expenses.forEach((expense) => {
    const payerId = expense.paidBy._id ? expense.paidBy._id.toString() : expense.paidBy.toString();
    const paidByMe = payerId === me;
    const paidByFriend = payerId === friendId;

    if (!paidByMe && !paidByFriend) return; // Ignore if neither paid

    expense.splits.forEach((split) => {
      if (split.status !== "accepted") return;

      const splitUserId = split.user._id ? split.user._id.toString() : split.user.toString();

      if (paidByFriend && splitUserId === me) {
        expenseYouOwePaise = add(
          expenseYouOwePaise,
          split.amountPaise,
        );
      } else if (paidByMe && splitUserId === friendId) {
        expenseTheyOwePaise = add(
          expenseTheyOwePaise,
          split.amountPaise,
        );
      }
    });
  });

  // Filter out orphan/deleted-expense settlements to prevent leakage
  const activeSettlements = filterActiveSettlements(settlements, expenses);

  // 2Sum accepted active settlements

// 2 Sum accepted settlements using exact allocations when available.
  let settledByMePaise = 0;
  let settledByFriendPaise = 0;

  const activeExpenseIds = new Set(expenses.map((e) => getId(e._id)));

  activeSettlements.forEach((settlement) => {
    if (settlement.status !== "accepted") return;

    const fromId = getId(settlement.from);
    const toId = getId(settlement.to);

    const paidByMe = fromId === me && toId === friendId;
    const paidByFriend = fromId === friendId && toId === me;

    if (!paidByMe && !paidByFriend) return;

    let applicableAmountPaise = 0;

    if (
      Array.isArray(settlement.allocations) &&
      settlement.allocations.length > 0
    ) {
      // New settlements: count only allocations belonging to these expenses.
      settlement.allocations.forEach((allocation) => {
        const expenseId = getId(allocation.expense);

        if (activeExpenseIds.has(expenseId)) {
          applicableAmountPaise = add(
            applicableAmountPaise,
            allocation.amountPaise,
          );
        }
      });
    } else {
      // Legacy settlements: retain the previous total-amount behavior.
      applicableAmountPaise = settlement.amountPaise;
    }

    if (paidByMe) {
      settledByMePaise = add(settledByMePaise, applicableAmountPaise);
    } else {
      settledByFriendPaise = add(
        settledByFriendPaise,
        applicableAmountPaise,
      );
    }
  });

  // Optional debug audit mode (LEDGER_DEBUG=true)
  if (process.env.LEDGER_DEBUG === "true") {
    console.log(`[LEDGER_DEBUG] [calculateFriendBalance] me=${me} friend=${friendId}`);
    console.log(`  - Gross expenseTheyOwePaise: ${expenseTheyOwePaise}`);
    console.log(`  - Gross expenseYouOwePaise: ${expenseYouOwePaise}`);
    console.log(`  - Filtered activeSettlements count: ${activeSettlements.length} (out of ${settlements.length})`);
    console.log(`  - settledByMePaise: ${settledByMePaise}`);
    console.log(`  - settledByFriendPaise: ${settledByFriendPaise}`);
  }

  // 3Symmetric Uncapped Ledger Offset with zero-expense safeguard:
  // If no active expenses exist, both sides owe exactly 0. This prevents phantom balances on orphan settlements.
  if (expenseTheyOwePaise === 0 && expenseYouOwePaise === 0) {
    if (process.env.LEDGER_DEBUG === "true") {
      console.log(`  - No active expenses: returning zero balances.`);
    }
    return {
      youOwe: 0,
      theyOwe: 0,
      netBalance: 0,
    };
  }

  // Compute uncapped net friend balance (positive means they owe me, negative means I owe them)
  const netFriendBalancePaise = subtract(
    subtract(expenseTheyOwePaise, settledByFriendPaise),
    subtract(expenseYouOwePaise, settledByMePaise),
  );

  const youOwePaise =
    netFriendBalancePaise < 0 ? -netFriendBalancePaise : 0;
  const theyOwePaise = netFriendBalancePaise > 0
    ? netFriendBalancePaise
    : 0;

  if (process.env.LEDGER_DEBUG === "true") {
    console.log(`  - Final normalized outstandings (paise): youOwe=${youOwePaise}, theyOwe=${theyOwePaise}, netBalance=${netFriendBalancePaise}`);
  }

  // Assert accounting invariants
  assertLedgerInvariants(
    youOwePaise,
    theyOwePaise,
    netFriendBalancePaise,
  );

  return {
    youOwe: paiseToRupees(youOwePaise),
    theyOwe: paiseToRupees(theyOwePaise),
    netBalance: signedPaiseToRupees(netFriendBalancePaise),
  };
};

/**
 * Calculates outstanding balances across all friends for the ledger view.
 *
 * @param {string} me - Current user ID string
 * @param {Array} friendships - List of friendship objects
 * @param {Array} expenses - All expenses involving the user
 * @param {Array} settlements - All accepted settlements for the user
 * @returns {Array} - Formatted ledger entries per friend
 */
export const calculateNetBalances = (me, friendships, expenses, settlements) => {
  return friendships.map((f) => {
    const friend = f.user1._id.toString() === me ? f.user2 : f.user1;
    const friendId = friend._id.toString();

    // 1Filter expenses and settlements for this specific friend
    const friendExpenses = expenses.filter((e) => {
      const payerId = e.paidBy._id ? e.paidBy._id.toString() : e.paidBy.toString();
      const hasMe = e.splits.some((s) => (s.user._id ? s.user._id.toString() : s.user.toString()) === me);
      const hasFriend = e.splits.some((s) => (s.user._id ? s.user._id.toString() : s.user.toString()) === friendId);
      return (payerId === me && hasFriend) || (payerId === friendId && hasMe);
    });

    const friendSettlements = settlements.filter((s) => {
      const fromId = s.from._id ? s.from._id.toString() : s.from.toString();
      const toId = s.to._id ? s.to._id.toString() : s.to.toString();
      return (fromId === me && toId === friendId) || (fromId === friendId && toId === me);
    });

    // 2Calculate balance
    const { youOwe, theyOwe, netBalance } = calculateFriendBalance(me, friendId, friendExpenses, friendSettlements);

    // 3 Count pending expenses between me and this friend
    let pendingExpenses = 0;
    friendExpenses.forEach((e) => {
      const payerId = e.paidBy._id ? e.paidBy._id.toString() : e.paidBy.toString();
      const paidByMe = payerId === me;

      e.splits.forEach((split) => {
        const splitUserId = split.user._id ? split.user._id.toString() : split.user.toString();
        if (split.status === "pending") {
          if (paidByMe && splitUserId === friendId) {
            pendingExpenses += 1;
          } else if (!paidByMe && splitUserId === me) {
            pendingExpenses += 1;
          }
        }
      });
    });

    return {
      friend,
      youOwe,
      theyOwe,
      netBalance,
      pendingExpenses,
    };
  });
};

/**
 * Calculates global summaries (youOwe, youGet, thisMonth spent) for the dashboard
 * by aggregating simplified friend-by-friend net outstanding balances.
 *
 * @param {string} me - Current user ID string
 * @param {Array} expenses - All expenses involving the user
 * @param {Array} settlements - All accepted settlements for the user
 * @param {Date} monthStart - Javascript Date object representing start of current month
 * @returns {Object} - Dashboard summary totals
 */
export const calculateDashboardSummary = (me, expenses, settlements, monthStart) => {
  let youOwePaise = 0;
  let youGetPaise = 0;
  let thisMonthPaise = 0;
  let youPaidPaise = 0;

  // 1 Find all unique friend IDs involved in any transactions
  const friendIds = new Set();
  expenses.forEach((e) => {
    const payerId = e.paidBy._id ? e.paidBy._id.toString() : e.paidBy.toString();
    if (payerId !== me) friendIds.add(payerId);
    e.splits.forEach((s) => {
      const uid = s.user._id ? s.user._id.toString() : s.user.toString();
      if (uid !== me) friendIds.add(uid);
    });
  });

  settlements.forEach((s) => {
    const fromId = s.from._id ? s.from._id.toString() : s.from.toString();
    const toId = s.to._id ? s.to._id.toString() : s.to.toString();
    if (fromId !== me) friendIds.add(fromId);
    if (toId !== me) friendIds.add(toId);
  });

  // 2Sum up net friend-by-friend relations
  friendIds.forEach((friendId) => {
    // Filter relevant records
    const friendExpenses = expenses.filter((e) => {
      const payerId = e.paidBy._id ? e.paidBy._id.toString() : e.paidBy.toString();
      const hasMe = e.splits.some((s) => (s.user._id ? s.user._id.toString() : s.user.toString()) === me);
      const hasFriend = e.splits.some((s) => (s.user._id ? s.user._id.toString() : s.user.toString()) === friendId);
      return (payerId === me && hasFriend) || (payerId === friendId && hasMe);
    });

    const friendSettlements = settlements.filter((s) => {
      const fromId = s.from._id ? s.from._id.toString() : s.from.toString();
      const toId = s.to._id ? s.to._id.toString() : s.to.toString();
      return (fromId === me && toId === friendId) || (fromId === friendId && toId === me);
    });

    const { netBalance } = calculateFriendBalance(me, friendId, friendExpenses, friendSettlements);
    const netBalancePaise = signedRupeesToPaise(netBalance);
    if (netBalancePaise > 0) {
      youGetPaise = add(youGetPaise, netBalancePaise);
    } else if (netBalancePaise < 0) {
      youOwePaise = add(youOwePaise, -netBalancePaise);
    }
  });

  // 3 Monthly personal spending and payment totals (independent of settlements)
  expenses.forEach((expense) => {
    const payerId = expense.paidBy._id ? expense.paidBy._id.toString() : expense.paidBy.toString();
    const paidByMe = payerId === me;
    const createdAt = new Date(expense.date || expense.createdAt);
    const isThisMonth = createdAt >= monthStart;

    const isSelfExpense = expense.splits.length === 1 &&
      (expense.splits[0].user._id ? expense.splits[0].user._id.toString() : expense.splits[0].user.toString()) === me;

    const mySplit = expense.splits.find((s) => {
      const uid = s.user._id ? s.user._id.toString() : s.user.toString();
      return uid === me;
    });

    const allFriendSplitsRejectedOrPending = !isSelfExpense && paidByMe && expense.splits
      .filter((s) => {
        const uid = s.user._id ? s.user._id.toString() : s.user.toString();
        return uid !== me;
      })
      .every((s) => s.status === "rejected" || s.status === "pending");

    if (isThisMonth) {
      if (isSelfExpense) {
        thisMonthPaise = add(thisMonthPaise, expense.totalPaise);
      } else if (paidByMe) {
        thisMonthPaise = add(
          thisMonthPaise,
          mySplit ? mySplit.amountPaise : 0,
        );
      } else if (!paidByMe && mySplit && mySplit.status === "accepted") {
        thisMonthPaise = add(thisMonthPaise, mySplit.amountPaise);
      }

      if (paidByMe && (isSelfExpense || !allFriendSplitsRejectedOrPending)) {
        youPaidPaise = add(youPaidPaise, expense.totalPaise);
      }
    }
  });

  return {
    netBalance: signedPaiseToRupees(
      subtract(youGetPaise, youOwePaise),
    ),
    youOwe: paiseToRupees(youOwePaise),
    youGet: paiseToRupees(youGetPaise),
    thisMonth: paiseToRupees(thisMonthPaise),
    youPaid: paiseToRupees(youPaidPaise),
  };
};

/**
 * Implements Chronological First-In, First-Out (FIFO) allocation of accepted settlements
 * to individual accepted expense splits.
 *
 * @param {string} me - Current user ID string
 * @param {string} friendId - Target friend ID string
 * @param {Array} expenses - All expenses between me and this friend
 * @param {Array} settlements - All accepted settlements between me and this friend
 * @returns {Object} - Mapping of paise amounts and status by expense ID
 */

export const allocateSettlementsFIFO = (me, friendId, expenses, settlements) => {
  const activeSettlements = filterActiveSettlements(settlements, expenses);

  // Legacy settlements still need FIFO allocation.
  let legacySettledToMePoolPaise = 0;
  let legacySettledToFriendPoolPaise = 0;

  // New settlements have exact per-expense allocations.
  const settledToMeByExpense = new Map();
  const settledToFriendByExpense = new Map();

  activeSettlements.forEach((settlement) => {
    const fromId = getId(settlement.from);
    const toId = getId(settlement.to);

    const friendPaidMe = fromId === friendId && toId === me;
    const iPaidFriend = fromId === me && toId === friendId;

    if (!friendPaidMe && !iPaidFriend) return;

    const hasExplicitAllocations =
      Array.isArray(settlement.allocations) &&
      settlement.allocations.length > 0;

    if (hasExplicitAllocations) {
      settlement.allocations.forEach((allocation) => {
        const expenseId = getId(allocation.expense);
        const amountPaise = allocation.amountPaise;

        if (!expenseId || amountPaise <= 0) return;

        const targetMap = friendPaidMe
          ? settledToMeByExpense
          : settledToFriendByExpense;

        targetMap.set(
          expenseId,
          add(targetMap.get(expenseId) || 0, amountPaise),
        );
      });
    } else {
      // Backward compatibility: old settlements have no exact allocations.
      if (friendPaidMe) {
        legacySettledToMePoolPaise = add(
          legacySettledToMePoolPaise,
          settlement.amountPaise,
        );
      } else {
        legacySettledToFriendPoolPaise = add(
          legacySettledToFriendPoolPaise,
          settlement.amountPaise,
        );
      }
    }
  });

  // Oldest expenses are settled first for legacy settlements.
  const sortedExpenses = [...expenses].sort((a, b) => {
    const timeA = new Date(a.date || a.createdAt).getTime();
    const timeB = new Date(b.date || b.createdAt).getTime();
    return timeA - timeB;
  });

  const allocationMap = {};
  sortedExpenses.forEach((expense) => {
    const expenseId = getId(expense._id);
    const payerId = getId(expense.paidBy);
    const paidByMe = payerId === me;
    const targetUserId = paidByMe ? friendId : me;

    const split = expense.splits.find(
      (item) => getId(item.user) === targetUserId
    );

    if (!split) {
      allocationMap[expenseId] = {
        paidAmountPaise: 0,
        remainingAmountPaise: 0,
        status: "none",
      };
      return;
    }

    if (split.status === "rejected") {
      allocationMap[expenseId] = {
        paidAmountPaise: 0,
        remainingAmountPaise: split.amountPaise,
        status: "rejected",
      };
      return;
    }

    if (split.status === "pending") {
      allocationMap[expenseId] = {
        paidAmountPaise: 0,
        remainingAmountPaise: split.amountPaise,
        status: "pending",
      };
      return;
    }

    const originalDebtPaise = split.amountPaise;

    // Explicit allocation for this expense and direction.
    const explicitMap = paidByMe
      ? settledToMeByExpense
      : settledToFriendByExpense;

    const explicitPaidPaise = Math.min(
      originalDebtPaise,
      explicitMap.get(expenseId) || 0
    );

    // Legacy FIFO allocation applies only to the remaining debt.
    const legacyPoolPaise = paidByMe
      ? legacySettledToMePoolPaise
      : legacySettledToFriendPoolPaise;

    const legacyPaidPaise = Math.min(
      subtract(originalDebtPaise, explicitPaidPaise),
      legacyPoolPaise,
    );

    if (paidByMe) {
      legacySettledToMePoolPaise = subtract(
        legacySettledToMePoolPaise,
        legacyPaidPaise,
      );
    } else {
      legacySettledToFriendPoolPaise = subtract(
        legacySettledToFriendPoolPaise,
        legacyPaidPaise,
      );
    }

    const paidAmountPaise = add(explicitPaidPaise, legacyPaidPaise);
    const remainingAmountPaise = subtract(
      originalDebtPaise,
      paidAmountPaise,
    );

    let status = "open";

    if (remainingAmountPaise === 0) {
      status = "settled";
    } else if (paidAmountPaise > 0) {
      status = "partially_settled";
    }

    allocationMap[expenseId] = {
      paidAmountPaise,
      remainingAmountPaise,
      status,
    };
  });

  return allocationMap;
};


/**
 * Derives the comprehensive status for an expense based on the user's perspective,
 * split approvals, and settlement states.
 *
 * @param {string} me - Current user ID string
 * @param {Object} expense - The expense object (populated splits.user and paidBy)
 * @param {Set<string>} settledFriendIds - Set of friend IDs who have accepted settlements with me for this expense
 * @returns {Object} - { status, acceptedCount, totalFriends, settledFriends }
 */

export const deriveExpenseStatus = (me, expense, allocationsByFriend = {}) => {
  const payerId = getId(expense.paidBy);
  const paidByMe = payerId === me;

  const getUid = (split) => getId(split.user);

  const friendSplits = expense.splits.filter(
    (split) => getUid(split) !== payerId
  );

  const totalFriends = friendSplits.length;

  const isSelfExpense =
    expense.splits.length === 1 &&
    getUid(expense.splits[0]) === payerId;

  if (isSelfExpense) {
    return {
      status: "settled",
      acceptedCount: 0,
      totalFriends: 0,
      settledFriends: 0,
    };
  }

  const hasPending = friendSplits.some(
    (split) => split.status === "pending"
  );

  const hasRejected = friendSplits.some(
    (split) => split.status === "rejected"
  );

  const acceptedSplits = friendSplits.filter(
    (split) => split.status === "accepted"
  );

  const acceptedCount = acceptedSplits.length;

  if (hasPending) {
    return {
      status: "pending",
      acceptedCount,
      totalFriends,
      settledFriends: 0,
    };
  }

  if (hasRejected) {
    return {
      status: "rejected",
      acceptedCount,
      totalFriends,
      settledFriends: 0,
    };
  }

  let settledFriends = 0;
  let hasAnyPayment = false;


  if (paidByMe) {
    acceptedSplits.forEach((split) => {
      const friendId = getUid(split);
      const allocation = allocationsByFriend[friendId];

      const paidAmountPaise = Math.min(
        split.amountPaise,
        allocation?.paidAmountPaise || 0,
      );

      const remainingAmountPaise = subtract(
        split.amountPaise,
        paidAmountPaise,
      );

      if (paidAmountPaise > 0) hasAnyPayment = true;
      if (remainingAmountPaise === 0) settledFriends++;
    });
  } else {
    const mySplit = expense.splits.find((split) => getUid(split) === me);
    const myAllocation = allocationsByFriend[me];

    if (mySplit?.status === "accepted") {
      const myAmountPaise = mySplit.amountPaise;
      const paidAmountPaise = Math.min(
        myAmountPaise,
        myAllocation?.paidAmountPaise || 0,
      );

      if (paidAmountPaise > 0) hasAnyPayment = true;
      if (subtract(myAmountPaise, paidAmountPaise) === 0) {
        settledFriends = 1;
      }
    }
  }

  let status = "open";

  if (paidByMe) {
    if (settledFriends === acceptedCount) {
      status = "settled";
    } else if (hasAnyPayment) {
      status = "partially_settled";
    }
  } else {
    const mySplit = expense.splits.find((split) => getUid(split) === me);

    if (mySplit?.status === "accepted") {
      const myAmountPaise = mySplit.amountPaise;
      const paidAmountPaise = Math.min(
        myAmountPaise,
        allocationsByFriend[me]?.paidAmountPaise || 0,
      );

      if (subtract(myAmountPaise, paidAmountPaise) === 0) {
        status = "settled";
      } else if (paidAmountPaise > 0) {
        status = "partially_settled";
      }
    }
  }

  return {
    status,
    acceptedCount,
    totalFriends,
    settledFriends,
  };
};