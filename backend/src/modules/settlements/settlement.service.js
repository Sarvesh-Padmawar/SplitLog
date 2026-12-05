import Settlement from "../../models/Settlement.model.js";
import Expense from "../../models/Expense.model.js";
import Friendship from "../../models/Friendship.model.js";
import Notification from "../../models/Notification.model.js";
import User from "../../models/User.model.js";
import { calculateFriendBalance, allocateSettlementsFIFO } from "../../utils/balanceUtils.js";
import { ApiError } from "../../utils/ApiError.js";
import mongoose from "mongoose";
import { add, formatRupees } from "../../utils/money.js";
import { subtract } from "../../utils/money.js";
import { rupeesToPaise } from "../expenses/expenseMoney.js";
import { incrementGroupBalanceVersion } from "../../utils/groupBalanceVersion.js";
import { emitNotificationCreated } from "../notifications/notification.delivery.js";
import { activeExpenseFilter } from "../../utils/expenseRevisions.js";

function assertSameSettlementRequest(
  settlement,
  { friendId, requestedAmountPaise, method, reference },
) {
  const samePayload =
    settlement.to.toString() === friendId.toString()
    && settlement.amountPaise === requestedAmountPaise
    && settlement.method === method
    && settlement.reference === reference;

  if (!samePayload) {
    throw new ApiError(409, "Client request ID was already used with a different payload");
  }
}

/**
 * Initiates a new settlement request.
 * Performs deep ledger math check to block overpayments.
 */

export const initiateSettlement = async ({
  from,
  friendId,
  amount,
  clientRequestId,
  method,
  reference,
}) => {
  const amountText = String(amount);
  if (!/^\d+(?:\.\d{1,2})?$/.test(amountText)) {
    throw new ApiError(400, "Invalid settlement data");
  }
  const requestedAmountPaise = rupeesToPaise(amountText);

  if (
    !friendId
    || !Number.isSafeInteger(requestedAmountPaise)
    || requestedAmountPaise <= 0
  ) {
    throw new ApiError(400, "Invalid settlement data");
  }

  const session = await mongoose.startSession();
  let settlement;
  let replayed = false;
  let duplicateKeyError;

  try {
    await session.withTransaction(async () => {
      if (clientRequestId) {
        const existing = await Settlement.findOne({
          from,
          clientRequestId,
        }).session(session);

        if (existing) {
          assertSameSettlementRequest(existing, {
            friendId,
            requestedAmountPaise,
            method,
            reference,
          });
          settlement = existing;
          replayed = true;
          return;
        }
      }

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

      // 2. Fetch all shared expenses: normal and group expenses.
      const expenses = await Expense.find(activeExpenseFilter({
        $or: [
          { paidBy: friendId, "splits.user": from },
          { paidBy: from, "splits.user": friendId },
        ],
      })).session(session);

      const pairSettlements = await Settlement.find({
        status: { $in: ["accepted", "pending"] },
        $or: [
          { from, to: friendId },
          { from: friendId, to: from },
        ],
      }).session(session);
      const acceptedSettlements = pairSettlements.filter(
        (item) => item.status === "accepted",
      );
      const pendingSettlements = pairSettlements.filter(
        (item) =>
          item.status === "pending"
          && item.from.toString() === from.toString()
          && item.to.toString() === friendId.toString(),
      );

      // 3. Calculate the unreserved outstanding balance.
      const { youOwe, theyOwe } = calculateFriendBalance(
        from.toString(),
        friendId.toString(),
        expenses,
        acceptedSettlements
      );

      const outstandingBalancePaise = rupeesToPaise(String(youOwe));
      const reservedBalancePaise = pendingSettlements.reduce(
        (sum, item) => add(sum, item.amountPaise),
        0,
      );
      const availableBalancePaise = subtract(
        outstandingBalancePaise,
        reservedBalancePaise,
      );

      if (availableBalancePaise <= 0) {
        if (theyOwe > 0) {
          throw new ApiError(
            400,
            "You cannot initiate a settlement because this friend owes you"
          );
        }

        throw new ApiError(400, "No outstanding balance to settle");
      }

      if (requestedAmountPaise > availableBalancePaise) {
        throw new ApiError(
          400,
          `Requested amount exceeds the available balance of ₹${formatRupees(availableBalancePaise)}`,
        );
      }

      // 4. Reserve pending FIFO allocations as well as accepted allocations.
      const allocationMap = allocateSettlementsFIFO(
        from.toString(),
        friendId.toString(),
        expenses,
        [
          ...acceptedSettlements,
          ...pendingSettlements.map((item) => ({
            ...item.toObject(),
            status: "accepted",
          })),
        ],
      );

      // 5. Build allocations for the requested amount from -> friendId.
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
      let remainingToAllocatePaise = requestedAmountPaise;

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
            amountPaise: requestedAmountPaise,
            currency: "INR",
            status: "pending",
            expenses: settlementExpenseIds,
            allocations,
            clientRequestId,
            method,
            reference,
          },
        ],
        { session }
      );

      settlement = createdSettlement;
    });
  } catch (error) {
    if (clientRequestId && error?.code === 11000) {
      duplicateKeyError = error;
    } else {
      throw error;
    }
  } finally {
    await session.endSession();
  }

  if (duplicateKeyError) {
    const existing = await Settlement.findOne({ from, clientRequestId });
    if (!existing) throw duplicateKeyError;
    assertSameSettlementRequest(existing, {
      friendId,
      requestedAmountPaise,
      method,
      reference,
    });
    settlement = existing;
    replayed = true;
  }

  if (replayed) return settlement;

  // 6. Notify only after the transaction commits.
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

  try {
    await session.withTransaction(async () => {
      // The conditional update claims this pending settlement transactionally.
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
        },
      );
      const pendingSettlement = acceptedSettlement;

      if (!pendingSettlement) {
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

      const allocations = pendingSettlement.allocations || [];
      if (allocations.length > 0) {
        const pairExpenses = await Expense.find(activeExpenseFilter({
          $or: [
            { paidBy: pendingSettlement.to, "splits.user": pendingSettlement.from },
            { paidBy: pendingSettlement.from, "splits.user": pendingSettlement.to },
          ],
        })).session(session);
        const pairSettlements = await Settlement.find({
          status: { $in: ["accepted", "pending"] },
          $or: [
            { from: pendingSettlement.from, to: pendingSettlement.to },
            { from: pendingSettlement.to, to: pendingSettlement.from },
          ],
          _id: { $ne: pendingSettlement._id },
        }).session(session);
        const acceptedSettlements = pairSettlements.filter(
          (item) => item.status === "accepted",
        );
        const otherPendingSettlements = pairSettlements.filter(
          (item) =>
            item.status === "pending"
            && item.from.toString() === pendingSettlement.from.toString()
            && item.to.toString() === pendingSettlement.to.toString(),
        );
        const allocationMap = allocateSettlementsFIFO(
          pendingSettlement.from.toString(),
          pendingSettlement.to.toString(),
          pairExpenses,
          [
            ...acceptedSettlements,
            ...otherPendingSettlements.map((item) => ({
              ...item.toObject(),
              status: "accepted",
            })),
          ],
        );
        const expensesById = new Map(
          pairExpenses.map((expense) => [expense._id.toString(), expense]),
        );
        const requestedByExpense = new Map();

        allocations.forEach((allocation) => {
          const expenseId = allocation.expense.toString();
          requestedByExpense.set(
            expenseId,
            add(
              requestedByExpense.get(expenseId) || 0,
              allocation.amountPaise,
            ),
          );
        });

        for (const [expenseId, amountPaise] of requestedByExpense) {
          const expense = expensesById.get(expenseId);
          const payerId = expense?.paidBy.toString();
          const debtorSplit = expense?.splits.find(
            (split) =>
              split.user.toString() === pendingSettlement.from.toString(),
          );
          const availableAllocationPaise =
            allocationMap[expenseId]?.remainingAmountPaise;

          if (
            !expense
            || payerId !== pendingSettlement.to.toString()
            || debtorSplit?.status !== "accepted"
            || !Number.isSafeInteger(amountPaise)
            || amountPaise <= 0
            || !Number.isSafeInteger(availableAllocationPaise)
            || amountPaise > availableAllocationPaise
          ) {
            throw new ApiError(
              409,
              "Settlement allocation is no longer available",
            );
          }
        }
      }

      // 2. Collect every affected group.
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

      // 3. Increment each affected group's concurrency token exactly once.
      for (const groupId of affectedGroupIds) {
        await incrementGroupBalanceVersion(groupId, session);
      }
    });
  } finally {
    await session.endSession();
  }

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
