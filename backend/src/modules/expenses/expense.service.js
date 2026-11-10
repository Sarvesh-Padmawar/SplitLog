import Expense from "../../models/Expense.model.js";
import Notification from "../../models/Notification.model.js";
import User from "../../models/User.model.js";
import { buildSplits } from "./expense.utils.js";
import { deriveExpenseStatus } from "../../utils/balanceUtils.js";
import { socketManager } from "../../socket/socketManager.js";
import mongoose from "mongoose";
import { incrementDashboardVersions } from "../../utils/dashboardVersion.js";
import {
  incrementGroupBalanceVersion,
  logGroupBalanceInvalidation,
} from "../../utils/groupBalanceVersion.js";

const getAcceptedGroupSplitSignature = (paidBy, splits) =>
  JSON.stringify([
    paidBy.toString(),
    ...splits
      .filter((split) => split.status === "accepted")
      .map((split) => [split.user.toString(), Number(split.amount)])
      .sort(([userA], [userB]) => userA.localeCompare(userB)),
  ]);
/**
 * Creates a new expense, generates splits, and dispatches notifications.
 */
/**
 * Creates a new expense, generates splits, and dispatches notifications.
 * Expense creation and dashboard version updates are atomic.
 */
export const createExpense = async ({
  paidBy,
  totalAmount,
  splits = [],
  description,
  location,
  category,
  date,
}) => {
  if (!totalAmount || totalAmount <= 0) {
    const error = new Error("Invalid total amount");
    error.status = 400;
    throw error;
  }

  let finalSplits = [];
  let participants = new Set();

  const session = await mongoose.startSession();

  let expense;

  try {
    await session.withTransaction(async () => {
      finalSplits = await buildSplits({
        paidBy,
        totalAmount,
        splits,
        session,
      });

      participants = new Set([
        paidBy.toString(),
        ...finalSplits.map((s) => s.user.toString()),
      ]);
      const [createdExpense] = await Expense.create(
        [
          {
            paidBy,
            totalAmount,
            splits: finalSplits,
            description,
            location,
            category,
            date,
          },
        ],
        { session }
      );

      await incrementDashboardVersions([...participants], session);

      expense = createdExpense;
    });
  } finally {
    await session.endSession();
  }

  // Notifications happen only after the financial transaction commits.
  try {
    const sender = await User.findById(paidBy).select("name");
    const senderName = sender?.name || "Someone";

    const notificationPromises = finalSplits
      .filter((s) => s.user.toString() !== paidBy.toString())
      .map((s) =>
        Notification.create({
          recipient: s.user,
          sender: paidBy,
          expense: expense._id,
          type: "split_request_pending",
          message: `${senderName} split ₹${s.amount} with you${
            description ? ` for "${description}"` : ""
          }`,
        })
      );

    await Promise.all(notificationPromises);
  } catch (notifErr) {
    console.error(
      "Failed to send expense notifications:",
      notifErr.message
    );
  }

  // Emit socket events after successful commit.
  participants.forEach((uid) => {
    socketManager.sendToUser(uid, "expense_created", expense);
  });

  return expense;
};

/**
 * Responds to an expense split (accept or reject).
 */
/**
 * Responds to an expense split (accept or reject).
 * Expense update and dashboard version increments are atomic.
 */
export const respondToExpenseSplit = async ({ userId, expenseId, status }) => {
  if (!["accepted", "rejected"].includes(status)) {
    const error = new Error("Status must be either accepted or rejected");
    error.status = 400;
    throw error;
  }

  const session = await mongoose.startSession();
  let expense;
  let groupBalanceVersion;

  try {
    await session.withTransaction(async () => {
      expense = await Expense.findOneAndUpdate(
        {
          _id: expenseId,
          splits: {
            $elemMatch: {
              user: userId,
              status: "pending",
            },
          },
        },
        {
          $set: {
            "splits.$.status": status,
          },
        },
        {
          new: true,
          runValidators: true,
          session,
        }
      );

      if (!expense) {
        const existingExpense = await Expense.findById(expenseId).session(session);

        if (!existingExpense) {
          const error = new Error("Expense not found");
          error.status = 404;
          throw error;
        }

        const splitExists = existingExpense.splits.some(
          (s) => s.user.toString() === userId.toString()
        );

        if (!splitExists) {
          const error = new Error("You are not part of this expense");
          error.status = 403;
          throw error;
        }

        const split = existingExpense.splits.find(
          (s) => s.user.toString() === userId.toString()
        );

        const error = new Error(`Split already ${split.status}`);
        error.status = 400;
        throw error;
      }

      const participants = [
        expense.paidBy,
        ...expense.splits.map((s) => s.user),
      ];

      await incrementDashboardVersions(participants, session);

      if (status === "accepted" && expense.group) {
        groupBalanceVersion = await incrementGroupBalanceVersion(
          expense.group,
          session
        );
      }
    });
  } finally {
    await session.endSession();
  }

  if (groupBalanceVersion !== undefined) {
    logGroupBalanceInvalidation(expense.group, groupBalanceVersion);
  }

  // Notification is sent after the transaction commits.
  if (status === "rejected") {
    try {
      const rejecter = await User.findById(userId).select("name");
      const rejecterName = rejecter?.name || "Someone";

      await Notification.create({
        recipient: expense.paidBy,
        sender: userId,
        expense: expense._id,
        type: "split_request_rejected",
        message: `${rejecterName} rejected your expense split${
          expense.description ? ` for "${expense.description}"` : ""
        }`,
      });
    } catch (notifErr) {
      console.error(
        "Failed to send split rejection notification:",
        notifErr.message
      );
    }
  }

  // Emit real-time events after commit.
  if (expense.group) {
    socketManager.sendToRoom(`group:${expense.group}`, "expense_updated", expense);
  } else {
    const participants = new Set([
      expense.paidBy.toString(),
      ...expense.splits.map((s) => s.user.toString()),
    ]);

    participants.forEach((uid) => {
      socketManager.sendToUser(uid, "expense_updated", expense);
    });
  }

  return expense;
};

/**
 * Edits an existing expense. Blocks updates if a settlement is already linked.
 */

export const updateExpense = async ({
  userId,
  expenseId,
  totalAmount,
  splits = [],
  description,
  location,
  category,
  date,
}) => {
  if (!totalAmount || totalAmount <= 0) {
    const error = new Error("Invalid total amount");
    error.status = 400;
    throw error;
  }

  const session = await mongoose.startSession();
  let updatedExpense;
  let oldParticipants = [];
  let groupBalanceVersion;

  try {
    await session.withTransaction(async () => {
      // Fetch the latest expense inside the transaction.
      const expense = await Expense.findById(expenseId).session(session);

      if (!expense) {
        const error = new Error("Expense not found");
        error.status = 404;
        throw error;
      }

      const paidBy = expense.paidBy.toString();

      if (paidBy !== userId.toString()) {
        const error = new Error("Only the payer can edit this expense");
        error.status = 403;
        throw error;
      }

      // Acquire a write lock to coordinate with settlement creation.
      await Expense.updateOne(
        { _id: expenseId },
        { $inc: { settlementLockVersion: 1 } },
        { session }
      );

      // Capture old participants before changing the splits.
      oldParticipants = [
        expense.paidBy,
        ...expense.splits.map((s) => s.user),
      ];
      const oldGroupBalanceSignature = expense.group
        ? getAcceptedGroupSplitSignature(expense.paidBy, expense.splits)
        : null;

      const { default: Settlement } = await import(
        "../../models/Settlement.model.js"
      );

      // Recheck settlement restrictions inside the transaction.
      const hasSettlement = await Settlement.exists({
        expenses: expenseId,
        status: { $in: ["accepted", "pending"] },
      }).session(session);

      if (hasSettlement) {
        const error = new Error(
          "Cannot edit expense after a settlement has been made"
        );
        error.status = 409;
        throw error;
      }

      let finalSplits = [];

      // Group expense edit logic.
      if (expense.group) {
        const { default: Group } = await import(
          "../../models/Group.model.js"
        );

        const group = await Group.findOne({
          _id: expense.group,
          isActive: true,
        }).session(session);

        if (!group) {
          const error = new Error("Group not found or has been deleted");
          error.status = 404;
          throw error;
        }

        const editorInGroup = group.members.some(
          (m) => m.toString() === userId.toString()
        );

        if (!editorInGroup) {
          const error = new Error(
            "Access denied. You are not a member of this group"
          );
          error.status = 403;
          throw error;
        }

        for (const split of splits) {
          const splitUserInGroup = group.members.some(
            (m) => m.toString() === split.user.toString()
          );

          if (!splitUserInGroup) {
            const error = new Error(
              `Split user ${split.user} is not a member of this group`
            );
            error.status = 400;
            throw error;
          }
        }

        const payerSplit = splits.find(
          (s) => s.user.toString() === paidBy
        );

        if (payerSplit) {
          const splitSum = splits.reduce(
            (sum, s) => sum + Number(s.amount),
            0
          );

          if (Math.abs(splitSum - totalAmount) > 0.01) {
            const error = new Error(
              `Sum of splits (₹${splitSum.toFixed(2)}) must equal total amount (₹${totalAmount.toFixed(2)})`
            );
            error.status = 400;
            throw error;
          }

          finalSplits = splits.map((s) => {
            const isPayer = s.user.toString() === paidBy;

            return {
              user: s.user,
              amount: s.amount,
              status: isPayer ? "accepted" : "pending",
            };
          });
        } else {
          const splitSum = splits.reduce(
            (sum, s) => sum + Number(s.amount),
            0
          );

          const payerShare = Number(
            (totalAmount - splitSum).toFixed(2)
          );

          if (payerShare < 0) {
            const error = new Error("Split amount exceeds total amount");
            error.status = 400;
            throw error;
          }

          finalSplits = splits.map((s) => ({
            user: s.user,
            amount: s.amount,
            status: "pending",
          }));

          if (payerShare > 0) {
            finalSplits.push({
              user: paidBy,
              amount: payerShare,
              status: "accepted",
            });
          }
        }
      } else {
        // Personal expense validation uses the same transaction.
        finalSplits = await buildSplits({
          paidBy,
          totalAmount,
          splits,
          session,
        });
      }

      expense.totalAmount = totalAmount;
      expense.splits = finalSplits;
      expense.description = description;
      expense.location = location;

      if (category) expense.category = category;
      if (date) expense.date = date;

      await expense.save({ session });

      // Include old and new participants to refresh everyone affected.
      const affectedParticipants = [
        ...oldParticipants,
        expense.paidBy,
        ...finalSplits.map((s) => s.user),
      ];

      await incrementDashboardVersions(
        affectedParticipants,
        session
      );

      if (
        expense.group &&
        oldGroupBalanceSignature !==
          getAcceptedGroupSplitSignature(expense.paidBy, finalSplits)
      ) {
        groupBalanceVersion = await incrementGroupBalanceVersion(
          expense.group,
          session
        );
      }

      updatedExpense = expense;
    });
  } finally {
    await session.endSession();
  }

  if (groupBalanceVersion !== undefined) {
    logGroupBalanceInvalidation(updatedExpense.group, groupBalanceVersion);
  }

  // Notifications are sent only after the transaction commits.
 try {
  const editor = await User.findById(userId).select("name");
  const editorName = editor?.name || "Someone";

  const notificationPromises = updatedExpense.splits
    .filter((s) => s.user.toString() !== userId.toString())
    .map(async (s) => {
      const message = `${editorName} updated the expense split with you${
        updatedExpense.description
          ? ` for "${updatedExpense.description}"`
          : ""
      }`;

      const existingNotification = await Notification.findOne({
        recipient: s.user,
        expense: updatedExpense._id,
        type: "split_request_pending",
        read: false,
      });

      if (existingNotification) {
        existingNotification.sender = userId;
        existingNotification.message = message;
        existingNotification.createdAt = new Date();

        await existingNotification.save();
      } else {
        await Notification.create({
          recipient: s.user,
          sender: userId,
          expense: updatedExpense._id,
          type: "split_request_pending",
          message,
        });
      }
    });

  await Promise.all(notificationPromises);
  } catch (notifErr) {
    console.error(
      "Failed to send expense update notifications:",
      notifErr.message
    );
  }

  // Emit real-time events after the transaction commits.
  if (updatedExpense.group) {
    socketManager.sendToRoom(
      `group:${updatedExpense.group}`,
      "expense_updated",
      updatedExpense
    );
  } else {
    const participants = new Set([
      updatedExpense.paidBy.toString(),
      ...updatedExpense.splits.map((s) => s.user.toString()),
      ...oldParticipants.map((id) => id.toString()),
    ]);

    participants.forEach((uid) => {
      socketManager.sendToUser(uid, "expense_updated", updatedExpense);
    });
  }

  return updatedExpense;
};


/**
 * Deletes an expense. Cleans up references in Settlements.
 */

export const removeExpense = async ({ userId, expenseId }) => {
  const session = await mongoose.startSession();

  let deletedExpense;
  let participants = [];
  let groupBalanceVersion;

  try {
    await session.withTransaction(async () => {
      // Fetch the latest expense inside the transaction.
      const expense = await Expense.findById(expenseId).session(session);

      if (!expense) {
        const error = new Error("Expense not found");
        error.status = 404;
        throw error;
      }

      const paidBy = expense.paidBy.toString();

      if (paidBy !== userId.toString()) {
        const error = new Error("Only the payer can delete this expense");
        error.status = 403;
        throw error;
      }
      // Acquire a write lock to coordinate with settlement creation.
      await Expense.updateOne(
        { _id: expenseId },
        { $inc: { settlementLockVersion: 1 } },
        { session }
      );
      // Verify group membership inside the transaction.
      if (expense.group) {
        const { default: Group } = await import(
          "../../models/Group.model.js"
        );

        const group = await Group.findOne({
          _id: expense.group,
          isActive: true,
        }).session(session);

        if (!group) {
          const error = new Error("Group not found or has been deleted");
          error.status = 404;
          throw error;
        }

        const isMember = group.members.some(
          (m) => m.toString() === userId.toString()
        );

        if (!isMember) {
          const error = new Error(
            "Access denied. You are not a member of this group"
          );
          error.status = 403;
          throw error;
        }
      }

      const { default: Settlement } = await import(
        "../../models/Settlement.model.js"
      );

      // Recheck settlement restrictions inside the transaction.
      const hasSettlement = await Settlement.exists({
        expenses: expenseId,
        status: { $in: ["accepted", "pending"] },
      }).session(session);

      if (hasSettlement) {
        const error = new Error(
          "Cannot delete expense after a settlement has been made"
        );
        error.status = 409;
        throw error;
      }

      // Capture participants before deletion.
      participants = [
        expense.paidBy,
        ...expense.splits.map((s) => s.user),
      ];

      // Delete expense.
      const deleteResult = await Expense.deleteOne(
        { _id: expenseId },
        { session }
      );

      if (deleteResult.deletedCount !== 1) {
        const error = new Error("Expense could not be deleted");
        error.status = 409;
        throw error;
      }

      // Remove references from all settlements.
      await Settlement.updateMany(
        { expenses: expenseId },
        { $pull: { expenses: expenseId } },
        { session }
      );

      // Invalidate every affected dashboard.
      await incrementDashboardVersions(participants, session);

      if (expense.group) {
        groupBalanceVersion = await incrementGroupBalanceVersion(
          expense.group,
          session
        );
      }

      deletedExpense = expense;
    });
  } finally {
    await session.endSession();
  }

  if (groupBalanceVersion !== undefined) {
    logGroupBalanceInvalidation(deletedExpense.group, groupBalanceVersion);
  }

  // Notifications are sent only after successful commit.
  try {
    const deleter = await User.findById(userId).select("name");
    const deleterName = deleter?.name || "Someone";

    const notificationPromises = deletedExpense.splits
      .filter((s) => s.user.toString() !== userId.toString())
      .map((s) =>
        Notification.create({
          recipient: s.user,
          sender: userId,
          type: "expense_deleted",
          message: `${deleterName} deleted the expense: "${
            deletedExpense.description || "Expense"
          }"`,
        })
      );

    await Promise.all(notificationPromises);
  } catch (notifErr) {
    console.error(
      "Failed to send expense delete notifications:",
      notifErr.message
    );
  }

  // Emit events only after successful commit.
  const eventData = {
    expenseId: deletedExpense._id,
    group: deletedExpense.group,
  };

  if (deletedExpense.group) {
    socketManager.sendToRoom(
      `group:${deletedExpense.group}`,
      "expense_deleted",
      eventData
    );
  } else {
    const uniqueParticipants = new Set(
      participants.map((id) => id.toString())
    );

    uniqueParticipants.forEach((uid) => {
      socketManager.sendToUser(
        uid,
        "expense_deleted",
        eventData
      );
    });
  }

  return { success: true };
};


/**
 * Fetches the detail view of a single expense with full dynamic settlement context.
 */
export const fetchExpenseDetails = async ({ userId, expenseId }) => {
  const expense = await Expense.findById(expenseId)
    .populate("paidBy", "name username _id avatar")
    .populate("splits.user", "name username _id avatar")
    .populate("group", "name _id");

  if (!expense) {
    const error = new Error("Expense not found");
    error.status = 404;
    throw error;
  }

  const me = userId.toString();
  const payerId = expense.paidBy._id.toString();

  // Only payer or split participants can view
  const involved =
    payerId === me ||
    expense.splits.some((s) => s.user._id.toString() === me);

  if (!involved) {
    const error = new Error("Access denied");
    error.status = 403;
    throw error;
  }

  const paidByMe = payerId === me;

  // Self-expense flag
  const isSelfExpense =
    expense.splits.length === 1 &&
    expense.splits[0].user._id.toString() === payerId;

  // Fetch accepted settlements to know which friends settled this expense
  const { default: Settlement } = await import("../../models/Settlement.model.js");
  const acceptedSettlements = await Settlement.find({
    status: "accepted",
    $or: [{ from: me }, { to: me }],
    expenses: expense._id,
  });

  // Map of friendId → settled (either from me or to me covering this expense)
  const settledFriendIds = new Set();
  acceptedSettlements.forEach((s) => {
    const other = s.from.toString() === me ? s.to.toString() : s.from.toString();
    settledFriendIds.add(other);
  });

  // Build participants list
  const participants = expense.splits.map((split) => {
    const uid = split.user._id.toString();
    const isPayer = uid === payerId;
    const isMe = uid === me;

    // Settlement status for this participant
    let settlementStatus = "unsettled";
    if (isPayer) {
      settlementStatus = "paid"; // payer already disbursed
    } else if (settledFriendIds.has(uid)) {
      settlementStatus = "paid";
    }

    return {
      userId: uid,
      name: split.user.name,
      username: split.user.username,
      avatar: split.user.avatar,
      amount: split.amount,
      isPayer,
      isMe,
      responseStatus: isPayer ? "accepted" : split.status, // payer auto-accepted
      settlementStatus,
    };
  });

  // Derive overall status and progress metrics
  const { status, acceptedCount, totalFriends, settledFriends } = deriveExpenseStatus(me, expense, settledFriendIds);

  return {
    id: expense._id,
    title: expense.description || "Expense",
    category: expense.category || "other",
    totalAmount: expense.totalAmount,
    date: expense.date || expense.createdAt,
    paidBy: {
      id: expense.paidBy._id,
      name: expense.paidBy.name,
      username: expense.paidBy.username,
    },
    paidByMe,
    isSelfExpense,
    notes: expense.location || null,
    createdAt: expense.createdAt,
    status,
    acceptedCount: paidByMe ? acceptedCount : undefined,
    totalFriends: paidByMe ? totalFriends : undefined,
    settledFriends: paidByMe ? settledFriends : undefined,
    participants,
    group: expense.group ? {
      _id: expense.group._id,
      name: expense.group.name,
    } : null,
  };
};
