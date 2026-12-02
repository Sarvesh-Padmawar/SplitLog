import Settlement from "../../models/Settlement.model.js";
import Expense from "../../models/Expense.model.js";
import Friendship from "../../models/Friendship.model.js";
import Notification from "../../models/Notification.model.js";
import User from "../../models/User.model.js";
import { calculateFriendBalance, allocateSettlementsFIFO } from "../../utils/balanceUtils.js";
import { ApiError } from "../../utils/ApiError.js";
import mongoose from "mongoose";
import { incrementDashboardVersions } from "../../utils/dashboardVersion.js";
import { formatRupees } from "../../utils/money.js";
import { subtract } from "../../utils/money.js";
import { rupeesToPaise } from "../expenses/expenseMoney.js";
import {
  incrementGroupBalanceVersion,
  logGroupBalanceInvalidation,
} from "../../utils/groupBalanceVersion.js";
import { emitNotificationCreated } from "../notifications/notification.delivery.js";
import { activeExpenseFilter } from "../../utils/expenseRevisions.js";
/**
 * Initiates a new settlement request.
 * Performs deep ledger math check to block overpayments.
 */

export const initiateSettlement = async ({ from, friendId, amount }) => {
  const requestedAmountPaise = rupeesToPaise(amount);

  if (!friendId || requestedAmountPaise <= 0) {
    throw new ApiError(400, "Invalid settlement data");
  }

  const session = await mongoose.startSession();
  let settlement;

  try {
    await session.withTransaction(async () => {
      // 1. Verify friendship.
      const isFriend = await Friendship.findOne({
        $or: [
          { user1: from, user2: friendId },
          { user1: friendId, user2: from },
        ],
      }).session(session);

      if (!isFriend) {
        throw new ApiError(403, "You are not friends with this user");
      }

      // 2. Check for an existing pending settlement in this direction.
      const existingPending = await Settlement.findOne({
        from,
        to: friendId,
        status: "pending",
      }).session(session);

      if (existingPending) {
        throw new ApiError(
          400,
          "You already have a pending settlement with this friend"
        );
      }

      // 3. Fetch all shared expenses: normal and group expenses.
      const expenses = await Expense.find(activeExpenseFilter({
        $or: [
          { paidBy: friendId, "splits.user": from },
          { paidBy: from, "splits.user": friendId },
        ],
      })).session(session);

      const acceptedSettlements = await Settlement.find({
        status: "accepted",
        $or: [
          { from, to: friendId },
          { from: friendId, to: from },
        ],
      }).session(session);

      // 4. Calculate the outstanding balance.
      const { youOwe, theyOwe } = calculateFriendBalance(
        from.toString(),
        friendId.toString(),
        expenses,
        acceptedSettlements
      );

      const outstandingBalancePaise = rupeesToPaise(String(youOwe));

      if (outstandingBalancePaise <= 0) {
        if (theyOwe > 0) {
          throw new ApiError(
            400,
            "You cannot initiate a settlement because this friend owes you"
          );
        }

        throw new ApiError(400, "No outstanding balance to settle");
      }

      // Full settlement only. No partial settlement requests.
      if (requestedAmountPaise !== outstandingBalancePaise) {
        throw new ApiError(
          400,
          `Full settlement required. Outstanding amount is ₹${formatRupees(outstandingBalancePaise)}`
        );
      }

      // 5. Calculate existing FIFO allocations.
      const allocationMap = allocateSettlementsFIFO(
        from.toString(),
        friendId.toString(),
        expenses,
        acceptedSettlements
      );

      // 6. Build new allocations for the debt from -> friendId.
      // The friend must have paid these expenses, and "from" must
      // have an accepted split in each expense.
      const eligibleExpenses = expenses
        .filter((expense) => {
          const payerId = expense.paidBy._id
            ? expense.paidBy._id.toString()
            : expense.paidBy.toString();

          return payerId === friendId.toString();
        })
        .sort((a, b) => {
          const timeA = new Date(a.date || a.createdAt).getTime();
          const timeB = new Date(b.date || b.createdAt).getTime();
          return timeA - timeB;
        });

      const allocations = [];
      let remainingToAllocatePaise = outstandingBalancePaise;

      for (const expense of eligibleExpenses) {
        if (remainingToAllocatePaise <= 0) break;

        const split = expense.splits.find((item) => {
          const splitUserId = item.user._id
            ? item.user._id.toString()
            : item.user.toString();

          return (
            splitUserId === from.toString() &&
            item.status === "accepted"
          );
        });

        if (!split) continue;

        const expenseAllocation = allocationMap[expense._id.toString()];

        const remainingDebtPaise = expenseAllocation
          ? expenseAllocation.remainingAmountPaise
          : split.amountPaise;

        if (remainingDebtPaise <= 0) continue;

        const allocatedAmountPaise = Math.min(
          remainingDebtPaise,
          remainingToAllocatePaise,
        );

        if (allocatedAmountPaise <= 0) continue;

        allocations.push({
          expense: expense._id,
          amountPaise: allocatedAmountPaise,
        });

        remainingToAllocatePaise = subtract(
          remainingToAllocatePaise,
          allocatedAmountPaise,
        );
      }

      if (remainingToAllocatePaise > 0) {
        throw new ApiError(
          409,
          "Unable to allocate the full outstanding balance to eligible expenses"
        );
      }

      // 7. Lock only expenses included in the new allocations.
      const settlementExpenseIds = allocations.map(
        (allocation) => allocation.expense
      );

      const sortedExpenseIds = [...settlementExpenseIds].sort((a, b) =>
        a.toString().localeCompare(b.toString())
      );

      for (const expenseId of sortedExpenseIds) {
        const lockedExpense = await Expense.findOneAndUpdate(
          activeExpenseFilter({ _id: expenseId }),
          { $inc: { settlementLockVersion: 1 } },
          { new: true, session }
        );

        if (!lockedExpense) {
          throw new ApiError(
            409,
            "An expense changed while creating the settlement. Please retry."
          );
        }
      }

      // 8. Create the pending settlement with exact allocations.
      const [createdSettlement] = await Settlement.create(
        [
          {
            from,
            to: friendId,
            amountPaise: outstandingBalancePaise,
            currency: "INR",
            status: "pending",
            expenses: settlementExpenseIds,
            allocations,
          },
        ],
        { session }
      );

      settlement = createdSettlement;
    });
  } finally {
    await session.endSession();
  }

  // 9. Notify only after the transaction commits.
  try {
    const sender = await User.findById(from).select("name");
    const senderName = sender?.name || "Someone";

    const notification = await Notification.create({
      recipient: friendId,
      sender: from,
      settlement: settlement._id,
      type: "settlement_request",
      message: `${senderName} sent you a settlement request of ₹${formatRupees(settlement.amountPaise)}`,
    });
    await emitNotificationCreated(notification);
  } catch (notifErr) {
    console.error(
      "Failed to send settlement notification:",
      notifErr.message
    );
  }

  return settlement;
};


/**
 * Approves a pending settlement request (updates status to accepted).
 */

export const approveSettlement = async ({ userId, settlementId }) => {
  console.log("[Settlement] approveSettlement called");

  if (!settlementId) {
    throw new ApiError(400, "Settlement ID is required");
  }

  const session = await mongoose.startSession();

  let acceptedSettlement;
  const groupBalanceVersions = [];

  try {
    await session.withTransaction(async () => {
      // 1. Atomically accept only a pending settlement addressed to this user.
      acceptedSettlement = await Settlement.findOneAndUpdate(
        {
          _id: settlementId,
          to: userId,
          status: "pending",
        },
        {
          $set: { status: "accepted" },
        },
        {
          new: true,
          runValidators: true,
          session,
        }
      );

      if (!acceptedSettlement) {
        const settlement = await Settlement.findById(settlementId).session(
          session
        );

        if (!settlement) {
          throw new ApiError(404, "Settlement not found");
        }

        if (settlement.to.toString() !== userId.toString()) {
          throw new ApiError(403, "Unauthorized action");
        }

        throw new ApiError(
          400,
          `Settlement already ${settlement.status}`
        );
      }

      // 2. Invalidate both users' dashboard caches.
      await incrementDashboardVersions(
        [acceptedSettlement.from, acceptedSettlement.to],
        session
      );

      // 3. Collect every affected group.
      const affectedGroupIds = new Set();

      // Group-page settlement: its explicitly associated group.
      if (acceptedSettlement.group) {
        affectedGroupIds.add(acceptedSettlement.group.toString());
      }

      // Friend-page settlement: groups belonging to allocated expenses.
      const allocatedExpenseIds = (
        acceptedSettlement.allocations || []
      )
        .map((allocation) => allocation.expense)
        .filter(Boolean);

      if (allocatedExpenseIds.length > 0) {
        const allocatedExpenses = await Expense.find(activeExpenseFilter({
          _id: { $in: allocatedExpenseIds },
          group: { $ne: null },
        }))
          .select("group")
          .session(session);

        allocatedExpenses.forEach((expense) => {
          if (expense.group) {
            affectedGroupIds.add(expense.group.toString());
          }
        });
      }

      // 4. Invalidate each affected group's balance cache exactly once.
      for (const groupId of affectedGroupIds) {
        const version = await incrementGroupBalanceVersion(
          groupId,
          session
        );

        groupBalanceVersions.push({
          groupId,
          version,
        });
      }
    });
  } finally {
    await session.endSession();
  }

  // 5. Log cache invalidations after successful transaction commit.
  groupBalanceVersions.forEach(({ groupId, version }) => {
    logGroupBalanceInvalidation(groupId, version);
  });

  return acceptedSettlement;
};


/**
 * Declines a pending settlement request.
 */
export const declineSettlement = async ({ userId, settlementId, reason }) => {
  if (!settlementId) {
    throw new ApiError(400, "Settlement ID is required");
  }

  const settlement = await Settlement.findById(settlementId);
  if (!settlement) {
    throw new ApiError(404, "Settlement not found");
  }

  // Only the creditor (to) can reject
  if (settlement.to.toString() !== userId.toString()) {
    throw new ApiError(403, "Unauthorized action");
  }

  if (settlement.status !== "pending") {
    throw new ApiError(400, `Settlement already ${settlement.status}`);
  }

  settlement.status = "rejected";
  settlement.rejectionReason = reason?.trim() || "No reason provided";
  await settlement.save();

  return settlement;
};
