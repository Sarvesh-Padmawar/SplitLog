import Expense from "../../models/Expense.model.js";
import Notification from "../../models/Notification.model.js";
import User from "../../models/User.model.js";
import { buildSplits } from "./expense.utils.js";
import {
  allocateSettlementsFIFO,
  deriveExpenseStatus,
} from "../../utils/balanceUtils.js";
import { socketManager } from "../../socket/socketManager.js";
import { emitNotificationCreated } from "../notifications/notification.delivery.js";
import mongoose from "mongoose";
import { incrementGroupBalanceVersion } from "../../utils/groupBalanceVersion.js";
import { ApiError } from "../../utils/ApiError.js";
import { allocate } from "./splitEngine.js";
import { formatRupees, sum, subtract } from "../../utils/money.js";
import { paiseToRupees, rupeesToPaise } from "./expenseMoney.js";
import {
  serializeExpense,
  serializeMoneyPayload,
} from "../../utils/moneySerialization.js";
import {
  assertSameExpenseRequest,
  findExpenseByClientRequestId,
  isDuplicateKeyError,
} from "./expenseIdempotency.js";
import {
  activeExpenseFilter,
  createExpenseSnapshot,
  expenseSnapshotsEqual,
  incrementExpenseRevision,
} from "../../utils/expenseRevisions.js";
import {
  allMemberIds,
  isActiveMember,
} from "../../utils/groupMembers.js";

const createExpenseRevision = async (revision, session) => {
  const { default: ExpenseRevision } = await import(
    "../../models/ExpenseRevision.model.js"
  );
  return ExpenseRevision.create([revision], { session });
};

const getAcceptedGroupSplitSignature = (paidBy, splits) =>
  JSON.stringify([
    paidBy.toString(),
    ...splits
      .filter((split) => split.status === "accepted")
      .map((split) => [split.user.toString(), split.amountPaise])
      .sort(([userA], [userB]) => userA.localeCompare(userB)),
  ]);
/**
 * Creates a new expense, generates splits, and dispatches notifications.
 */
/**
 * Creates a new expense, generates splits, and dispatches notifications.
 * Expense creation and its associated database writes are atomic.
 */
export const createExpense = async ({
  paidBy,
  totalAmount,
  splits = [],
  description,
  location,
  category,
  date,
  clientRequestId,
}) => {
  const totalPaise = rupeesToPaise(totalAmount);
  if (totalPaise <= 0) {
    throw new ApiError(400, "Invalid total amount");
  }
  if (
    clientRequestId !== undefined &&
    (typeof clientRequestId !== "string" ||
      clientRequestId.length === 0 ||
      clientRequestId.trim() !== clientRequestId ||
      clientRequestId.length > 128)
  ) {
    throw new ApiError(
      400,
      "clientRequestId must be a non-empty string of at most 128 characters.",
    );
  }

  let finalSplits = [];
  let participants = new Set();
  let isReplay = false;
  let duplicateKeyError;

  const session = await mongoose.startSession();

  let expense;

  try {
    await session.withTransaction(async () => {
      finalSplits = await buildSplits({
        paidBy,
        totalPaise,
        splits,
        session,
      });

      if (clientRequestId) {
        const existing = await findExpenseByClientRequestId(
          paidBy,
          clientRequestId,
          session,
        );
        if (existing) {
          assertSameExpenseRequest(existing, {
            paidBy,
            totalPaise,
            splits: finalSplits,
            description,
            location,
            category,
            date,
          });
          expense = existing;
          isReplay = true;
          return;
        }
      }

      participants = new Set([
        paidBy.toString(),
        ...finalSplits.map((s) => s.user.toString()),
      ]);
      const [createdExpense] = await Expense.create(
        [
          {
            paidBy,
            totalPaise,
            currency: "INR",
            splits: finalSplits,
            description,
            location,
            category,
            date,
            clientRequestId,
          },
        ],
        { session }
      );

      expense = await incrementExpenseRevision({
        Expense,
        expenseId: createdExpense._id,
        session,
      });
      await createExpenseRevision(
        {
          expenseId: expense._id,
          revisionNumber: expense.revisionCount,
          action: "created",
          actor: paidBy,
          before: null,
          after: createExpenseSnapshot(expense),
        },
        session,
      );

    });
  } catch (error) {
    if (clientRequestId && isDuplicateKeyError(error)) {
      duplicateKeyError = error;
    } else {
      throw error;
    }
  } finally {
    await session.endSession();
  }

  if (duplicateKeyError) {
    const existing = await findExpenseByClientRequestId(
      paidBy,
      clientRequestId,
    );
    if (!existing) {
      throw duplicateKeyError;
    }
    assertSameExpenseRequest(existing, {
      paidBy,
      totalPaise,
      splits: finalSplits,
      description,
      location,
      category,
      date,
    });
    expense = existing;
    isReplay = true;
  }

  if (isReplay) {
    return expense;
  }

  // Notifications happen only after the financial transaction commits.
  try {
    const sender = await User.findById(paidBy).select("name");
    const senderName = sender?.name || "Someone";

    const notificationPromises = finalSplits
      .filter(
        (s) =>
          s.user.toString() !== paidBy.toString() &&
          s.amountPaise > 0,
      )
      .map(async (s) => {
        const notification = await Notification.create({
          recipient: s.user,
          sender: paidBy,
          expense: expense._id,
          type: "split_request_pending",
          message: `${senderName} split ₹${formatRupees(s.amountPaise)} with you${
            description ? ` for "${description}"` : ""
          }`,
        });
        await emitNotificationCreated(notification);
      });

    await Promise.all(notificationPromises);
  } catch (notifErr) {
    console.error(
      "Failed to send expense notifications:",
      notifErr.message
    );
  }

  // Emit socket events after successful commit.
  participants.forEach((uid) => {
    socketManager.sendToUser(
      uid,
      "expense_created",
      serializeExpense(expense),
    );
  });

  return expense;
};

export const previewExpenseSplit = ({
  userId,
  totalAmount,
  participants,
  strategy,
  inputs,
}) => {
  if (participants[0] !== userId.toString()) {
    throw new ApiError(400, "The payer must be the first participant.");
  }

  const totalPaise = rupeesToPaise(totalAmount);
  const allocations = allocate({
    totalPaise,
    participants,
    strategy,
    inputs,
  });

  return allocations.map(({ userId: participantId, amountPaise }) => ({
    userId: participantId,
    amount: paiseToRupees(amountPaise),
  }));
};

/**
 * Responds to an expense split (accept or reject).
 */
/**
 * Responds to an expense split (accept or reject).
 * Expense update and its associated database writes are atomic.
 */
export const respondToExpenseSplit = async ({ userId, expenseId, status }) => {
  if (!["accepted", "rejected"].includes(status)) {
    throw new ApiError(400, "Status must be either accepted or rejected");
  }

  const session = await mongoose.startSession();
  let expense;
  let readNotification;

  try {
    await session.withTransaction(async () => {
      readNotification = undefined;

      const beforeExpense = await Expense.findOne(
        activeExpenseFilter({
          _id: expenseId,
          splits: {
            $elemMatch: {
              user: userId,
              status: "pending",
            },
          },
        }),
      ).session(session);

      if (!beforeExpense) {
        const existingExpense = await Expense.findOne(
          activeExpenseFilter({ _id: expenseId }),
        ).session(session);

        if (!existingExpense) {
          throw new ApiError(404, "Expense not found");
        }

        const splitExists = existingExpense.splits.some(
          (s) => s.user.toString() === userId.toString(),
        );

        if (!splitExists) {
          throw new ApiError(403, "You are not part of this expense");
        }

        const split = existingExpense.splits.find(
          (s) => s.user.toString() === userId.toString(),
        );
        throw new ApiError(400, `Split already ${split.status}`);
      }

      const beforeSnapshot = createExpenseSnapshot(beforeExpense);
      if (beforeExpense.group) {
        const { default: Group } = await import("../../models/Group.model.js");
        const group = await Group.findOne({
          _id: beforeExpense.group,
          isActive: true,
        }).session(session);
        if (!group || !isActiveMember(group, userId)) {
          throw new ApiError(
            403,
            "Only active group members can respond to expense splits",
          );
        }
      }

      expense = await Expense.findOneAndUpdate(
        activeExpenseFilter({
          _id: expenseId,
          splits: {
            $elemMatch: {
              user: userId,
              status: "pending",
            },
          },
        }),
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
        const existingExpense = await Expense.findOne(
          activeExpenseFilter({ _id: expenseId }),
        ).session(session);

        if (!existingExpense) {
          throw new ApiError(404, "Expense not found");
        }

        const splitExists = existingExpense.splits.some(
          (s) => s.user.toString() === userId.toString()
        );

        if (!splitExists) {
          throw new ApiError(403, "You are not part of this expense");
        }

        const split = existingExpense.splits.find(
          (s) => s.user.toString() === userId.toString()
        );

        throw new ApiError(400, `Split already ${split.status}`);
      }

      const revisionedExpense = await incrementExpenseRevision({
        Expense,
        expenseId: expense._id,
        session,
      });
      expense.revisionCount = revisionedExpense.revisionCount;
      await createExpenseRevision(
        {
          expenseId: expense._id,
          revisionNumber: expense.revisionCount,
          action: "edited",
          actor: userId,
          before: beforeSnapshot,
          after: createExpenseSnapshot(expense),
        },
        session,
      );

      const participants = [
        expense.paidBy,
        ...expense.splits.map((s) => s.user),
      ];

      readNotification = await Notification.findOneAndUpdate(
        {
          recipient: userId,
          expense: expenseId,
          type: "split_request_pending",
          read: false,
        },
        { read: true },
        { new: true, session },
      );

      if (status === "accepted" && expense.group) {
        await incrementGroupBalanceVersion(expense.group, session);
      }
    });
  } finally {
    await session.endSession();
  }

  if (readNotification) {
    try {
      socketManager.sendToUser(userId.toString(), "notification_read", {
        notificationId: readNotification._id,
      });
    } catch (error) {
      console.error(
        "[ExpenseService] Failed to emit notification_read after split response:",
        error,
      );
    }
  }

  // Notification is sent after the transaction commits.
  if (status === "rejected") {
    try {
      const rejecter = await User.findById(userId).select("name");
      const rejecterName = rejecter?.name || "Someone";

      const notification = await Notification.create({
        recipient: expense.paidBy,
        sender: userId,
        expense: expense._id,
        type: "split_request_rejected",
        message: `${rejecterName} rejected your expense split${
          expense.description ? ` for "${expense.description}"` : ""
        }`,
      });
      await emitNotificationCreated(notification);
    } catch (notifErr) {
      console.error(
        "Failed to send split rejection notification:",
        notifErr.message
      );
    }
  }

  // Emit real-time events after commit.
  if (expense.group) {
    socketManager.sendToRoom(
      `group:${expense.group}`,
      "expense_updated",
      serializeExpense(expense),
    );
  } else {
    const participants = new Set([
      expense.paidBy.toString(),
      ...expense.splits.map((s) => s.user.toString()),
    ]);

    participants.forEach((uid) => {
      socketManager.sendToUser(
        uid,
        "expense_updated",
        serializeExpense(expense),
      );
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
  const totalPaise = rupeesToPaise(totalAmount);
  if (totalPaise <= 0) {
    throw new ApiError(400, "Invalid total amount");
  }

  const session = await mongoose.startSession();
  let updatedExpense;
  let oldParticipants = [];
  let changed = false;

  try {
    await session.withTransaction(async () => {
      // Fetch the latest expense inside the transaction.
      const expense = await Expense.findOne(
        activeExpenseFilter({ _id: expenseId }),
      ).session(session);

      if (!expense) {
        throw new ApiError(404, "Expense not found");
      }

      const paidBy = expense.paidBy.toString();

      if (paidBy !== userId.toString()) {
        throw new ApiError(403, "Only the payer can edit this expense");
      }

      // Acquire a write lock to coordinate with settlement creation.
      await Expense.updateOne(
        activeExpenseFilter({ _id: expenseId }),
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
        throw new ApiError(
          409,
          "Cannot edit expense after a settlement has been made"
        );
      }

      let finalSplits = [];
      const beforeSnapshot = createExpenseSnapshot(expense);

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
          throw new ApiError(404, "Group not found or has been deleted");
        }

        if (!isActiveMember(group, userId)) {
          throw new ApiError(
            403,
            "Access denied. Only active group members can edit group expenses"
          );
        }

        const seenSplitUsers = new Set();
        const suppliedSplits = splits.map((split) => {
          if (!split?.user || split.amount === undefined || split.amount === null) {
            throw new ApiError(400, "Invalid split data.");
          }
          const userId = split.user.toString();
          if (seenSplitUsers.has(userId)) {
            throw new ApiError(400, `Duplicate user in splits: ${userId}`);
          }
          seenSplitUsers.add(userId);
          if (!isActiveMember(group, userId)) {
            throw new ApiError(
              400,
              `Split user ${userId} is not an active member of this group`,
            );
          }
          return {
            user: split.user,
            userId,
            amountPaise: rupeesToPaise(split.amount),
          };
        });

        const payerSplit = suppliedSplits.find(
          (split) => split.userId === paidBy,
        );
        const friendSplits = suppliedSplits.filter(
          (split) => split.userId !== paidBy,
        );
        const friendTotalPaise = sum(
          friendSplits.map((split) => split.amountPaise),
        );
        const payerPaise = payerSplit
          ? payerSplit.amountPaise
          : subtract(totalPaise, friendTotalPaise);

        if (payerPaise < 0) {
          throw new ApiError(400, "Split amounts exceed the total amount.");
        }
        if (
          payerSplit &&
          sum(suppliedSplits.map((split) => split.amountPaise)) !== totalPaise
        ) {
          throw new ApiError(
            400,
            "Split amounts must equal the total amount exactly.",
          );
        }

        // The payer is first so any engine tie-break always favors the payer.
        const participantIds = [
          paidBy,
          ...friendSplits.map((split) => split.userId),
        ];
        const userById = new Map([
          [paidBy, expense.paidBy],
          ...friendSplits.map((split) => [split.userId, split.user]),
        ]);
        const allocations = allocate({
          totalPaise,
          participants: participantIds,
          strategy: "exact",
          inputs: {
            [paidBy]: payerPaise,
            ...Object.fromEntries(
              friendSplits.map((split) => [split.userId, split.amountPaise]),
            ),
          },
        });
        finalSplits = allocations
          .filter(
            ({ userId, amountPaise }) =>
              userId !== paidBy || payerSplit || amountPaise > 0,
          )
          .map(({ userId, amountPaise }) => ({
            user: userById.get(userId),
            amountPaise,
            status: userId === paidBy ? "accepted" : "pending",
          }));
      } else {
        // Personal expense validation uses the same transaction.
        finalSplits = await buildSplits({
          paidBy,
          totalPaise,
          splits,
          session,
        });
      }

      const prospectiveExpense = {
        ...(expense.toObject ? expense.toObject() : expense),
        totalPaise,
        currency: "INR",
        splits: finalSplits,
        description,
        location,
        category: category || expense.category,
        date: date || expense.date,
      };
      const afterSnapshot = createExpenseSnapshot(prospectiveExpense);

      if (expenseSnapshotsEqual(beforeSnapshot, afterSnapshot)) {
        updatedExpense = expense;
        return;
      }

      expense.totalPaise = totalPaise;
      expense.currency = "INR";
      expense.splits = finalSplits;
      expense.description = description;
      expense.location = location;
      if (category) expense.category = category;
      if (date) expense.date = date;

      const revisionedExpense = await incrementExpenseRevision({
        Expense,
        expenseId,
        session,
      });
      expense.revisionCount = revisionedExpense.revisionCount;

      await expense.save({ session });
      await createExpenseRevision(
        {
          expenseId: expense._id,
          revisionNumber: expense.revisionCount,
          action: "edited",
          actor: userId,
          before: beforeSnapshot,
          after: createExpenseSnapshot(expense),
        },
        session,
      );
      changed = true;

      if (
        expense.group &&
        oldGroupBalanceSignature !==
          getAcceptedGroupSplitSignature(expense.paidBy, finalSplits)
      ) {
        await incrementGroupBalanceVersion(expense.group, session);
      }

      updatedExpense = expense;
    });
  } finally {
    await session.endSession();
  }

  if (!changed) {
    return updatedExpense;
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
        await emitNotificationCreated(existingNotification);
      } else {
        const notification = await Notification.create({
          recipient: s.user,
          sender: userId,
          expense: updatedExpense._id,
          type: "split_request_pending",
          message,
        });
        await emitNotificationCreated(notification);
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
      serializeExpense(updatedExpense),
    );
  } else {
    const participants = new Set([
      updatedExpense.paidBy.toString(),
      ...updatedExpense.splits.map((s) => s.user.toString()),
      ...oldParticipants.map((id) => id.toString()),
    ]);

    participants.forEach((uid) => {
      socketManager.sendToUser(
        uid,
        "expense_updated",
        serializeExpense(updatedExpense),
      );
    });
  }

  return updatedExpense;
};


/**
 * Deletes an expense. Cleans up references in Settlements.
 */

export const removeExpense = async ({ userId, expenseId, deleteReason }) => {
  const session = await mongoose.startSession();

  let deletedExpense;
  let participants = [];

  try {
    await session.withTransaction(async () => {
      // Fetch the latest expense inside the transaction.
      const expense = await Expense.findOne(
        activeExpenseFilter({ _id: expenseId }),
      ).session(session);

      if (!expense) {
        throw new ApiError(404, "Expense not found");
      }

      const paidBy = expense.paidBy.toString();

      if (paidBy !== userId.toString()) {
        throw new ApiError(403, "Only the payer can delete this expense");
      }
      // Acquire a write lock to coordinate with settlement creation.
      await Expense.updateOne(
        activeExpenseFilter({ _id: expenseId }),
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
          throw new ApiError(404, "Group not found or has been deleted");
        }

        if (!isActiveMember(group, userId)) {
          throw new ApiError(
            403,
            "Access denied. Only active group members can delete group expenses"
          );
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
        throw new ApiError(
          409,
          "Cannot delete expense after a settlement has been made"
        );
      }

      // Capture participants before deletion.
      participants = [
        expense.paidBy,
        ...expense.splits.map((s) => s.user),
      ];

      const beforeSnapshot = createExpenseSnapshot(expense);
      const tombstone = await incrementExpenseRevision({
        Expense,
        expenseId,
        session,
        set: {
          deletedAt: new Date(),
          deletedBy: userId,
          ...(deleteReason ? { deleteReason } : {}),
        },
      });
      deletedExpense = tombstone;

      await createExpenseRevision(
        {
          expenseId,
          revisionNumber: tombstone.revisionCount,
          action: "deleted",
          actor: userId,
          reason: deleteReason,
          before: beforeSnapshot,
          after: null,
        },
        session,
      );

      // Remove references from all settlements.
      await Settlement.updateMany(
        { expenses: expenseId },
        { $pull: { expenses: expenseId } },
        { session }
      );

      if (expense.group) {
        await incrementGroupBalanceVersion(expense.group, session);
      }

    });
  } finally {
    await session.endSession();
  }

  // Notifications are sent only after successful commit.
  try {
    const deleter = await User.findById(userId).select("name");
    const deleterName = deleter?.name || "Someone";

    const notificationPromises = deletedExpense.splits
      .filter((s) => s.user.toString() !== userId.toString())
      .map(async (s) => {
        const notification = await Notification.create({
          recipient: s.user,
          sender: userId,
          type: "expense_deleted",
          message: `${deleterName} deleted the expense: "${
            deletedExpense.description || "Expense"
          }"`,
        });
        await emitNotificationCreated(notification);
      });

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
  const expense = await Expense.findOne(activeExpenseFilter({ _id: expenseId }))
    .populate("paidBy", "name username _id avatar")
    .populate("splits.user", "name username _id avatar")
    .populate("group", "name _id");

  if (!expense) {
    throw new ApiError(404, "Expense not found");
  }

  const me = userId.toString();
  const payerId = expense.paidBy._id.toString();

  let isGroupMember = false;
  if (expense.group) {
    const { default: Group } = await import("../../models/Group.model.js");
    const group = await Group.findById(expense.group._id).select("members");
    isGroupMember = allMemberIds(group).includes(me);
  }

  const involved =
    payerId === me ||
    expense.splits.some((s) => s.user._id.toString() === me) ||
    isGroupMember;

  if (!involved) {
    throw new ApiError(403, "Access denied");
  }

  const paidByMe = payerId === me;

  // Self-expense flag
  const isSelfExpense =
    expense.splits.length === 1 &&
    expense.splits[0].user._id.toString() === payerId;

  // Calculate the accepted payments allocated to this expense for each friend.
  const { default: Settlement } = await import("../../models/Settlement.model.js");
  const friendIds = expense.splits
    .map((split) => split.user._id.toString())
    .filter((userId) => userId !== payerId);
  const [sharedExpenses, acceptedSettlements] = await Promise.all([
    Expense.find(activeExpenseFilter({
      $or: [
        { paidBy: payerId, "splits.user": { $in: friendIds } },
        { paidBy: { $in: friendIds }, "splits.user": payerId },
      ],
    })),
    Settlement.find({
      status: "accepted",
      $or: [
        { from: { $in: friendIds }, to: payerId },
        { from: payerId, to: { $in: friendIds } },
      ],
    }),
  ]);
  const allocationsByFriend = {};
  friendIds.forEach((friendId) => {
    const pairExpenses = sharedExpenses.filter((sharedExpense) => {
      const sharedPayerId = sharedExpense.paidBy.toString();
      const hasCounterpartySplit = sharedExpense.splits.some(
        (split) => split.user.toString() === friendId,
      );
      const hasPayerSplit = sharedExpense.splits.some(
        (split) => split.user.toString() === payerId,
      );

      return (
        (sharedPayerId === payerId && hasCounterpartySplit) ||
        (sharedPayerId === friendId && hasPayerSplit)
      );
    });
    const pairSettlements = acceptedSettlements.filter(
      (settlement) =>
        (settlement.from.toString() === friendId &&
          settlement.to.toString() === payerId) ||
        (settlement.from.toString() === payerId &&
          settlement.to.toString() === friendId),
    );
    const allocationMap = allocateSettlementsFIFO(
      payerId,
      friendId,
      pairExpenses,
      pairSettlements,
    );
    allocationsByFriend[friendId] = allocationMap[expense._id.toString()] || {
      paidAmountPaise: 0,
      remainingAmountPaise: 0,
      status: "open",
    };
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
    } else {
      const paidAmountPaise = Math.min(
        split.amountPaise,
        allocationsByFriend[uid]?.paidAmountPaise || 0,
      );
      if (paidAmountPaise === split.amountPaise) {
        settlementStatus = "paid";
      } else if (paidAmountPaise > 0) {
        settlementStatus = "partially_settled";
      }
    }

    return {
      userId: uid,
      name: split.user.name,
      username: split.user.username,
      avatar: split.user.avatar,
      amount: paiseToRupees(split.amountPaise),
      isPayer,
      isMe,
      responseStatus: isPayer ? "accepted" : split.status, // payer auto-accepted
      settlementStatus,
    };
  });

  // Derive overall status and progress metrics
  const { status, acceptedCount, totalFriends, settledFriends } =
    deriveExpenseStatus(me, expense, allocationsByFriend);

  return {
    id: expense._id,
    title: expense.description || "Expense",
    category: expense.category || "other",
    totalAmount: paiseToRupees(expense.totalPaise),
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

export const fetchExpenseRevisions = async ({ userId, expenseId }) => {
  const expense = await Expense.findById(expenseId).select(
    "paidBy splits group",
  );
  if (!expense) {
    throw new ApiError(404, "Expense not found");
  }

  const requesterId = userId.toString();
  const isPayer = expense.paidBy.toString() === requesterId;
  const isSplitParticipant = expense.splits.some(
    (split) => split.user.toString() === requesterId,
  );

  let isGroupMember = false;
  if (expense.group) {
    const { default: Group } = await import("../../models/Group.model.js");
    const group = await Group.findById(expense.group).select("members");
    isGroupMember = allMemberIds(group).includes(requesterId);
  }

  if (!isPayer && !isSplitParticipant && !isGroupMember) {
    throw new ApiError(403, "Access denied");
  }

  const { default: ExpenseRevision } = await import(
    "../../models/ExpenseRevision.model.js"
  );
  const revisions = await ExpenseRevision.find({ expenseId })
    .sort({ revisionNumber: 1 })
    .populate("actor", "name username avatar")
    .lean();

  return revisions.map(serializeMoneyPayload);
};
