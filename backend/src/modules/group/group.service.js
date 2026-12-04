import mongoose from "mongoose";
import Group from "../../models/Group.model.js";
import User from "../../models/User.model.js";
import Expense from "../../models/Expense.model.js";
import Notification from "../../models/Notification.model.js";
import Settlement from "../../models/Settlement.model.js";
import { ApiError } from "../../utils/ApiError.js";
import { socketManager } from "../../socket/socketManager.js";
import { emitNotificationCreated } from "../notifications/notification.delivery.js";
import { incrementDashboardVersions } from "../../utils/dashboardVersion.js";
import { getCache, setCache } from "../../utils/cache.js";
import {
  incrementGroupBalanceVersion,
  logGroupBalanceInvalidation,
} from "../../utils/groupBalanceVersion.js";
import { allocateSettlementsFIFO } from "../../utils/balanceUtils.js";
import { allocate } from "../expenses/splitEngine.js";
import { formatRupees, sum } from "../../utils/money.js";
import { paiseToRupees, rupeesToPaise } from "../expenses/expenseMoney.js";
import { serializeExpense, serializeSettlement } from "../../utils/moneySerialization.js";
import {
  assertSameExpenseRequest,
  findExpenseByClientRequestId,
  isDuplicateKeyError,
} from "../expenses/expenseIdempotency.js";
import {
  activeExpenseFilter,
  createExpenseSnapshot,
  incrementExpenseRevision,
} from "../../utils/expenseRevisions.js";

const createExpenseRevision = async (revision, session) => {
  const { default: ExpenseRevision } = await import(
    "../../models/ExpenseRevision.model.js"
  );
  return ExpenseRevision.create([revision], { session });
};

const signedPaiseToRupees = (amountPaise) =>
  amountPaise < 0
    ? -paiseToRupees(-amountPaise)
    : paiseToRupees(amountPaise);

export const createGroup = async (userId, groupData) => {
  const { name, description } = groupData;

  const group = await Group.create({
    name,
    description,
    createdBy: userId,
    members: [userId],
  });

  // Emit real-time socket event
  socketManager.sendToUser(userId.toString(), "group_created", group);

  return group;
};

export const getMyGroups = async (userId) => {
  const groups = await Group.find({
    isActive: true,
    members: userId,
  })
    .populate("createdBy", "name username email")
    .sort({ createdAt: -1 });

  return groups;
};

export const getGroupDetails = async (userId, groupId) => {
  const group = await Group.findOne({
    _id: groupId,
    isActive: true,
  }).populate("members", "name username email avatar");

  if (!group) {
    throw new ApiError(404, "Group not found or has been deleted");
  }

  const isMember = group.members.some(
    (member) => member._id.toString() === userId.toString(),
  );

  if (!isMember) {
    throw new ApiError(
      403,
      "Access denied. You are not a member of this group",
    );
  }

  return group;
};

export const updateGroup = async (userId, groupId, updateData) => {
  let group = await Group.findOne({ _id: groupId, isActive: true });

  if (!group) {
    throw new ApiError(404, "Group not found or has been deleted");
  }

  if (group.createdBy.toString() !== userId.toString()) {
    throw new ApiError(
      403,
      "Access denied. Only the group creator can update details",
    );
  }

  if (updateData.name !== undefined) group.name = updateData.name;
  if (updateData.description !== undefined)
    group.description = updateData.description;

  await group.save();

  // Dispatch notification for group updated
  try {
    const updater = await User.findById(userId).select("name");
    const updaterName = updater?.name || "Someone";
    const notificationPromises = group.members
      .filter((m) => m.toString() !== userId.toString())
      .map(async (memberId) => {
        const notification = await Notification.create({
          recipient: memberId,
          sender: userId,
          type: "group_updated",
          message: `The group "${group.name}" was updated by ${updaterName}.`,
        });
        await emitNotificationCreated(notification);
      });
    await Promise.all(notificationPromises);
  } catch (notifErr) {
    console.error(
      "Failed to send group update notifications:",
      notifErr.message,
    );
  }

  // Emit real-time socket events
  socketManager.sendToRoom(`group:${group._id}`, "group_updated", group);

  return group;
};

export const deleteGroup = async (userId, groupId) => {
  const group = await Group.findOne({ _id: groupId, isActive: true });

  if (!group) {
    throw new ApiError(404, "Group not found or has already been deleted");
  }

  if (group.createdBy.toString() !== userId.toString()) {
    throw new ApiError(
      403,
      "Access denied. Only the group creator can delete the group",
    );
  }

  group.isActive = false;
  await group.save();

  return group;
};

export const addMember = async (creatorId, groupId, targetUsername) => {
  let group = await Group.findOne({ _id: groupId, isActive: true });

  if (!group) {
    throw new ApiError(404, "Group not found or has been deleted");
  }

  if (group.createdBy.toString() !== creatorId.toString()) {
    throw new ApiError(
      403,
      "Access denied. Only the group creator can add members",
    );
  }

  const targetUser = await User.findOne({ username: targetUsername }).select("_id");
  if (!targetUser) {
    throw new ApiError(404, "User with that username was not found");
  }
  const targetUserId = targetUser._id;

  const alreadyMember = group.members.some(
    (memberId) => memberId.toString() === targetUserId.toString(),
  );

  if (alreadyMember) {
    throw new ApiError(400, "User is already a member of this group");
  }

  const addResult = await Group.updateOne(
    {
      _id: groupId,
      isActive: true,
      members: { $ne: targetUserId },
    },
    {
      $addToSet: { members: targetUserId },
      $inc: { balanceVersion: 1 },
    },
  );

  if (addResult.modifiedCount !== 1) {
    const latestGroup = await Group.findOne({ _id: groupId, isActive: true });
    if (!latestGroup) {
      throw new ApiError(404, "Group not found or has been deleted");
    }
    if (
      latestGroup.members.some(
        (id) => id.toString() === targetUserId.toString(),
      )
    ) {
      throw new ApiError(400, "User is already a member of this group");
    }
    throw new ApiError(409, "Group changed while adding the member");
  }

  group = await Group.findById(groupId);
  if (!group) {
    throw new ApiError(404, "Group not found or has been deleted");
  }
  logGroupBalanceInvalidation(groupId, group.balanceVersion);

  // Dispatch notification for group added
  try {
    const creator = await User.findById(creatorId).select("name");
    const notification = await Notification.create({
      recipient: targetUserId,
      sender: creatorId,
      type: "group_added",
      message: `${creator?.name || "Someone"} added you to the group "${group.name}".`,
    });
    await emitNotificationCreated(notification);
  } catch (notifErr) {
    console.error("Failed to send group added notification:", notifErr.message);
  }

  await group.populate("members", "name username email avatar");

  // Emit real-time socket events
  // 1. Join the new user's active sockets to the group room in real time
  socketManager.joinRoom(targetUserId.toString(), `group:${group._id}`);

  // 2. Notify the new user directly that they were added
  socketManager.sendToUser(targetUserId.toString(), "group_added", group);

  // 3. Notify the room that the group was updated (new member added)
  socketManager.sendToRoom(`group:${group._id}`, "group_updated", group);

  return group;
};

export const removeMember = async (creatorId, groupId, targetUserId) => {
  let group = await Group.findOne({ _id: groupId, isActive: true });

  if (!group) {
    throw new ApiError(404, "Group not found or has been deleted");
  }

  if (group.createdBy.toString() !== creatorId.toString()) {
    throw new ApiError(
      403,
      "Access denied. Only the group creator can remove members",
    );
  }

  if (targetUserId.toString() === creatorId.toString()) {
    throw new ApiError(400, "Creator cannot be removed from the group");
  }

  const isMember = group.members.some(
    (memberId) => memberId.toString() === targetUserId.toString(),
  );

  if (!isMember) {
    throw new ApiError(400, "User is not a member of this group");
  }

  const removeResult = await Group.updateOne(
    {
      _id: groupId,
      isActive: true,
      members: targetUserId,
    },
    {
      $pull: { members: targetUserId },
      $inc: { balanceVersion: 1 },
    },
  );

  if (removeResult.modifiedCount !== 1) {
    const latestGroup = await Group.findOne({ _id: groupId, isActive: true });
    if (!latestGroup) {
      throw new ApiError(404, "Group not found or has been deleted");
    }
    throw new ApiError(400, "User is not a member of this group");
  }

  group = await Group.findById(groupId);
  if (!group) {
    throw new ApiError(404, "Group not found or has been deleted");
  }
  logGroupBalanceInvalidation(groupId, group.balanceVersion);

  // Dispatch notification for group removed
  try {
    const creator = await User.findById(creatorId).select("name");
    const notification = await Notification.create({
      recipient: targetUserId,
      sender: creatorId,
      type: "group_removed",
      message: `${creator?.name || "Someone"} removed you from the group "${group.name}".`,
    });
    await emitNotificationCreated(notification);
  } catch (notifErr) {
    console.error(
      "Failed to send group removed notification:",
      notifErr.message,
    );
  }

  await group.populate("members", "name username email avatar");

  // Emit real-time socket events
  // 1. Notify the removed user directly that they were removed
  socketManager.sendToUser(targetUserId.toString(), "group_removed", {
    groupId: group._id,
  });

  // 2. Notify the remaining members in the room that the group was updated
  socketManager.sendToRoom(`group:${group._id}`, "group_updated", group);

  // 3. Remove the target user's active sockets from the group room
  socketManager.leaveRoom(targetUserId.toString(), `group:${group._id}`);

  return group;
};

/**
 * Creates a new expense inside a group.
 * Validates group membership of creator and split users, and verifies splits sum.
 */
export const createGroupExpense = async (paidById, groupId, expenseData) => {
  const {
    totalAmount,
    description,
    category,
    splits,
    clientRequestId,
  } = expenseData;

  const totalPaise = rupeesToPaise(totalAmount);
  if (totalPaise <= 0) {
    throw new ApiError(400, "Invalid total amount");
  }
  if (
    clientRequestId !== undefined &&
    (typeof clientRequestId !== "string" ||
      clientRequestId.length === 0 ||
      clientRequestId.length > 128)
  ) {
    throw new ApiError(
      400,
      "clientRequestId must be a non-empty string of at most 128 characters.",
    );
  }

  if (!Array.isArray(splits) || splits.length === 0) {
    throw new ApiError(400, "At least one split is required");
  }

  let expense;
  let finalSplits = [];
  let participants = new Set();
  let groupBalanceVersion;
  let isReplay = false;
  let duplicateKeyError;

  const session = await mongoose.startSession();

  try {
    await session.withTransaction(async () => {
      // 1. Verify group exists inside the transaction.
      const group = await Group.findOne({
        _id: groupId,
        isActive: true,
      }).session(session);

      if (!group) {
        throw new ApiError(404, "Group not found or has been deleted");
      }

      // 2. Verify requester belongs to the group.
      const requesterInGroup = group.members.some(
        (memberId) => memberId.toString() === paidById.toString(),
      );

      if (!requesterInGroup) {
        throw new ApiError(
          403,
          "Access denied. You are not a member of this group",
        );
      }

      // 3. Validate participants and convert split amounts to paise.
      const payerId = paidById.toString();
      const seenUsers = new Set();
      const suppliedSplits = splits.map((split) => {
        if (!split?.user || split.amount === undefined || split.amount === null) {
          throw new ApiError(400, "Invalid split data.");
        }

        const userId = split.user.toString();
        if (seenUsers.has(userId)) {
          throw new ApiError(400, `Duplicate user in splits: ${userId}`);
        }
        seenUsers.add(userId);

        const splitUserInGroup = group.members.some(
          (memberId) => memberId.toString() === userId,
        );
        if (!splitUserInGroup) {
          throw new ApiError(
            400,
            `User ${userId} is not a member of this group`,
          );
        }

        return {
          user: split.user,
          userId,
          amountPaise: rupeesToPaise(split.amount),
        };
      });

      const suppliedPayerSplit = suppliedSplits.find(
        (split) => split.userId === payerId,
      );
      const friendSplits = suppliedSplits.filter(
        (split) => split.userId !== payerId,
      );
      // Payer first; the split engine's largest-remainder tie-break follows participant order.
      const participantIds = [
        payerId,
        ...friendSplits.map((split) => split.userId),
      ];
      const inputs = {
        [payerId]: suppliedPayerSplit?.amountPaise || 0,
        ...Object.fromEntries(
          friendSplits.map((split) => [split.userId, split.amountPaise]),
        ),
      };
      if (sum(Object.values(inputs)) !== totalPaise) {
        throw new ApiError(
          400,
          "Split amounts must equal the total amount exactly.",
        );
      }
      const allocations = allocate({
        totalPaise,
        participants: participantIds,
        strategy: "exact",
        inputs,
      });
      const userById = new Map([
        [payerId, paidById],
        ...friendSplits.map((split) => [split.userId, split.user]),
      ]);
      finalSplits = allocations
        .filter(
          ({ userId, amountPaise }) =>
            userId !== payerId ||
            suppliedPayerSplit ||
            amountPaise > 0,
        )
        .map(({ userId, amountPaise }) => ({
          user: userById.get(userId),
          amountPaise,
          status: userId === payerId ? "accepted" : "pending",
        }));

      participants = new Set([
        paidById.toString(),
        ...finalSplits.map((split) => split.user.toString()),
      ]);

      if (clientRequestId) {
        const existing = await findExpenseByClientRequestId(
          paidById,
          clientRequestId,
          session,
        );
        if (existing) {
          assertSameExpenseRequest(existing, {
            paidBy: paidById,
            group: groupId,
            totalPaise,
            splits: finalSplits,
            description,
            category,
          });
          expense = existing;
          isReplay = true;
          return;
        }
      }

      // 6. Create expense.
      const [createdExpense] = await Expense.create(
        [
          {
            paidBy: paidById,
            totalPaise,
            currency: "INR",
            splits: finalSplits,
            description,
            category: category || "other",
            group: groupId,
            clientRequestId,
          },
        ],
        { session },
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
          actor: paidById,
          before: null,
          after: createExpenseSnapshot(expense),
        },
        session,
      );

      // 7. Invalidate dashboard caches atomically.
      // 7. Invalidate dashboard and group balance caches atomically.
      await incrementDashboardVersions([...participants], session);

      groupBalanceVersion = await incrementGroupBalanceVersion(
        groupId,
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
      paidById,
      clientRequestId,
    );
    if (!existing) {
      throw duplicateKeyError;
    }
    assertSameExpenseRequest(existing, {
      paidBy: paidById,
      group: groupId,
      totalPaise,
      splits: finalSplits,
      description,
      category,
    });
    expense = existing;
    isReplay = true;
  }

  if (isReplay) {
    return expense;
  }

  logGroupBalanceInvalidation(groupId, groupBalanceVersion);

  // 8. Send notifications after successful commit.
  try {
    const sender = await User.findById(paidById).select("name");
    const senderName = sender?.name || "Someone";

    const notificationPromises = finalSplits
      .filter(
        (split) =>
          split.user.toString() !== paidById.toString() &&
          split.amountPaise > 0,
      )
      .map(async (split) => {
        const notification = await Notification.create({
          recipient: split.user,
          sender: paidById,
          expense: expense._id,
          type: "split_request_pending",
          message: `${senderName} split ₹${formatRupees(split.amountPaise)} with you${
            description ? ` for "${description}"` : ""
          }`,
        });
        await emitNotificationCreated(notification);
      });

    await Promise.all(notificationPromises);
  } catch (notifErr) {
    console.error(
      "Failed to send group expense notifications:",
      notifErr.message,
    );
  }

  // 9. Emit socket event after commit.
  socketManager.sendToRoom(
    `group:${groupId}`,
    "expense_created",
    serializeExpense(expense),
  );

  return expense;
};

/**
 * Gets all expenses belonging to a group, sorted newest first.
 */
export const getGroupExpenses = async (userId, groupId) => {
  // 1. Verify requester belongs to group
  const group = await Group.findOne({ _id: groupId, isActive: true });
  if (!group) {
    throw new ApiError(404, "Group not found or has been deleted");
  }

  const requesterInGroup = group.members.some(
    (memberId) => memberId.toString() === userId.toString(),
  );
  if (!requesterInGroup) {
    throw new ApiError(
      403,
      "Access denied. You are not a member of this group",
    );
  }

  // 2. Return populated group expenses
  const expenses = await Expense.find(activeExpenseFilter({
    group: groupId,
  }))
    .sort({ date: -1, createdAt: -1 })
    .populate("paidBy", "name username email avatar")
    .populate("splits.user", "name username email avatar");

  // Map to plain objects and inject currentUserShare and currentUserRole
  const expensesWithPerspective = expenses.map((expense) => {
    const expObj = expense.toObject();

    // Find the split corresponding to the current user
    const mySplit = expObj.splits.find(
      (s) => (s.user._id || s.user).toString() === userId.toString(),
    );

    const currentUserShare = mySplit
      ? paiseToRupees(mySplit.amountPaise)
      : 0;

    // Determine the user's role (payer vs. participant)
    const isPayer =
      (expObj.paidBy._id || expObj.paidBy).toString() === userId.toString();
    const currentUserRole = isPayer ? "payer" : "participant";

    return {
      ...serializeExpense(expObj),
      currentUserShare,
      currentUserRole,
    };
  });

  return expensesWithPerspective;
};

/**
 * Calculates net balances, total expenses, and resolves optimized debt settlements for a group.
 */
export const calculateGroupBalances = async (userId, groupId) => {
  // 1. Validate groupId format
  if (!groupId || !groupId.toString().match(/^[0-9a-fA-F]{24}$/)) {
    throw new ApiError(400, "Invalid group ID format");
  }

  // 2. Fetch group details populated with members
  const group = await Group.findOne({ _id: groupId, isActive: true }).populate(
    "members",
    "name username email avatar",
  );
  if (!group) {
    throw new ApiError(404, "Group not found or has been deleted");
  }

  // 3. Verify requesting user belongs to group
  const requesterInGroup = group.members.some(
    (member) => member._id.toString() === userId.toString(),
  );
  if (!requesterInGroup) {
    throw new ApiError(
      403,
      "Access denied. You are not a member of this group",
    );
  }

  // 4. Check Redis cache for group balances
  const balanceVersion = group.balanceVersion ?? 0;
  const cacheKey = `group:balances:${groupId}:v${balanceVersion}`;

  const cachedBalances = await getCache(cacheKey);

  if (cachedBalances) {
    // A concurrent commit can invalidate the version read before the cache lookup.
    const latestGroup = await Group.findById(groupId).select("balanceVersion");
    if ((latestGroup?.balanceVersion ?? 0) !== balanceVersion) {
      return calculateGroupBalances(userId, groupId);
    }
    console.info(
      `[Group Balance Cache] HIT group:${groupId} v${balanceVersion}`,
    );
    return cachedBalances;
  }

  console.info(
    `[Group Balance Cache] MISS group:${groupId} v${balanceVersion}`,
  );

  // 4. Fetch all group expenses (non-deleted ones)
  const expenses = await Expense.find(activeExpenseFilter({
    group: groupId,
  }));

  // 5. Calculate total expenses and net balances
  let totalExpensesPaise = 0;
  const balances = {};

  // Initialize all group members with zero balance
  for (const member of group.members) {
    balances[member._id.toString()] = 0;
  }

  for (const expense of expenses) {
    const payerId = expense.paidBy.toString();

    for (const split of expense.splits) {
      // Only approved splits should affect group balances
      if (split.status !== "accepted") {
        continue;
      }

      const participantId = split.user.toString();
      const splitAmountPaise = split.amountPaise;

      // Count only approved portions in total expenses
      totalExpensesPaise = sum([totalExpensesPaise, splitAmountPaise]);

      // Credit the payer for this approved share
      if (balances[payerId] !== undefined) {
        balances[payerId] = sum([balances[payerId], splitAmountPaise]);
      }

      // Debit the participant for this approved share
      if (balances[participantId] !== undefined) {
        balances[participantId] = sum([balances[participantId], -splitAmountPaise]);
      }
    }
  }

  // Fetch and incorporate all accepted group-scoped settlements to adjust balances

  // Fetch accepted settlements that affect this group.
  const { default: Settlement } =
    await import("../../models/Settlement.model.js");

  const groupExpenseIds = expenses.map((expense) => expense._id);

  const groupSettlements = await Settlement.find({
    status: "accepted",
    $or: [
      // Group-page settlements, including legacy records.
      { group: groupId },

      // Friend-page settlements allocated to expenses in this group.
      { "allocations.expense": { $in: groupExpenseIds } },
    ],
  });

  for (const settlement of groupSettlements) {
    const fromId = settlement.from.toString();
    const toId = settlement.to.toString();

    // Ignore settlements that do not involve members of this group.
    if (balances[fromId] === undefined || balances[toId] === undefined) {
      continue;
    }

    let applicableAmountPaise = 0;

    if (
      Array.isArray(settlement.allocations) &&
      settlement.allocations.length > 0
    ) {
      // New settlements: count only allocations belonging to this group.
      const groupExpenseIdSet = new Set(
        groupExpenseIds.map((id) => id.toString()),
      );

      for (const allocation of settlement.allocations) {
        const expenseId = allocation.expense?._id
          ? allocation.expense._id.toString()
          : allocation.expense?.toString();

        if (groupExpenseIdSet.has(expenseId)) {
          applicableAmountPaise = sum([
            applicableAmountPaise,
            allocation.amountPaise,
          ]);
        }
      }
    } else if (
      settlement.group &&
      settlement.group.toString() === groupId.toString()
    ) {
      // Legacy group settlements: preserve existing behavior.
      applicableAmountPaise = settlement.amountPaise;
    }

    if (applicableAmountPaise <= 0) continue;

    // from = debtor, to = creditor.
    balances[fromId] = sum([balances[fromId], applicableAmountPaise]);
    balances[toId] = sum([balances[toId], -applicableAmountPaise]);
  }

  // 6. Split users into creditors and debtors
  const creditors = [];
  const debtors = [];

  const memberBalances = group.members.map((member) => {
    const memberIdStr = member._id.toString();
    const balancePaise = balances[memberIdStr] || 0;

    if (balancePaise > 0) {
      creditors.push({
        userId: member._id,
        name: member.name,
        amountPaise: balancePaise,
      });
    } else if (balancePaise < 0) {
      debtors.push({
        userId: member._id,
        name: member.name,
        amountPaise: -balancePaise,
      });
    }

    return {
      user: {
        _id: member._id,
        name: member.name,
        email: member.email,
      },
      balance: signedPaiseToRupees(balancePaise),
    };
  });

  // 7. Greedy two-pointer settlement algorithm
  // Sort descending by amount so that we resolve large debts first
  debtors.sort((a, b) => b.amountPaise - a.amountPaise);
  creditors.sort((a, b) => b.amountPaise - a.amountPaise);

  let i = 0; // index for debtors
  let j = 0; // index for creditors
  const settlements = [];

  while (i < debtors.length && j < creditors.length) {
    const debtor = debtors[i];
    const creditor = creditors[j];

    const settleAmountPaise = Math.min(
      debtor.amountPaise,
      creditor.amountPaise,
    );

    if (settleAmountPaise > 0) {
      settlements.push({
        from: {
          _id: debtor.userId,
          name: debtor.name,
        },
        to: {
          _id: creditor.userId,
          name: creditor.name,
        },
        amount: paiseToRupees(settleAmountPaise),
      });
    }

    debtor.amountPaise -= settleAmountPaise;
    creditor.amountPaise -= settleAmountPaise;

    if (debtor.amountPaise === 0) {
      i++;
    }
    if (creditor.amountPaise === 0) {
      j++;
    }
  }

  const result = {
    totalExpenses: paiseToRupees(totalExpensesPaise),
    memberBalances,
    settlements,
  };

  // Avoid returning or caching a calculation based on a version changed mid-flight.
  const latestGroup = await Group.findById(groupId).select("balanceVersion");
  if ((latestGroup?.balanceVersion ?? 0) !== balanceVersion) {
    return calculateGroupBalances(userId, groupId);
  }

  await setCache(cacheKey, result, 300); // Cache for 5 minutes
  const latestGroupAfterCache =
    await Group.findById(groupId).select("balanceVersion");
  if ((latestGroupAfterCache?.balanceVersion ?? 0) !== balanceVersion) {
    return calculateGroupBalances(userId, groupId);
  }

  return result;
};

export const leaveGroup = async (userId, groupId) => {
  // 1. Fetch group
  const group = await Group.findOne({ _id: groupId, isActive: true });
  if (!group) {
    throw new ApiError(404, "Group not found or has been deleted");
  }

  // 2. Check membership
  const isMember = group.members.some(
    (m) => m.toString() === userId.toString(),
  );
  if (!isMember) {
    throw new ApiError(
      403,
      "Access denied. You are not a member of this group",
    );
  }

  // 3. Creator check: Option A - block entirely
  if (group.createdBy.toString() === userId.toString()) {
    throw new ApiError(
      400,
      "As the group creator, you cannot leave the group. You must delete or archive it instead.",
    );
  }

  // 4. Calculate user balance in this group
  const balancesSummary = await calculateGroupBalances(userId, groupId);
  const memberBalanceObj = balancesSummary.memberBalances.find(
    (mb) => mb.user._id.toString() === userId.toString(),
  );

  const balance = memberBalanceObj ? memberBalanceObj.balance : 0;
  if (balance !== 0) {
    const direction = balance > 0 ? "are owed" : "owe";
    const balancePaise = balance < 0
      ? -rupeesToPaise(String(-balance))
      : rupeesToPaise(String(balance));
    const absVal = formatRupees(
      balancePaise < 0 ? -balancePaise : balancePaise,
    );
    throw new ApiError(
      400,
      `You cannot leave the group because you have an outstanding balance. You ${direction} ₹${absVal}.`,
    );
  }

  const session = await mongoose.startSession();
  let groupBalanceVersion;
  const notificationsToEmit = [];
  try {
    await session.withTransaction(async () => {
      notificationsToEmit.length = 0;

      // 5. Remove user from group's members array
      const removeResult = await Group.updateOne(
        { _id: groupId, isActive: true, members: userId },
        { $pull: { members: userId } },
        { session },
      );
      if (removeResult.modifiedCount !== 1) {
        throw new ApiError(409, "Group membership changed. Please try again.");
      }
      groupBalanceVersion = await incrementGroupBalanceVersion(
        groupId,
        session,
      );

      // 6. Create Notification
      const leaver = await User.findById(userId)
        .select("name")
        .session(session);
      const creator = group.createdBy;

      const notification = new Notification({
        recipient: creator,
        sender: userId,
        type: "group_removed",
        message: `${leaver?.name || "A member"} has voluntarily left the group "${group.name}".`,
      });
      await notification.save({ session });
      notificationsToEmit.push(notification);
    });

    await Promise.all(notificationsToEmit.map(emitNotificationCreated));

    logGroupBalanceInvalidation(groupId, groupBalanceVersion);

    const updatedGroup = await Group.findById(groupId).populate(
      "members",
      "name username email avatar",
    );

    // 7. Socket.IO emissions outside transaction
    // Notify the leaver that they left the group
    socketManager.sendToUser(userId.toString(), "group_removed", {
      groupId: group._id,
    });

    // Notify remaining group members that the group was updated
    socketManager.sendToRoom(
      `group:${group._id}`,
      "group_updated",
      updatedGroup,
    );

    // Remove the leaver's active sockets from the group room
    socketManager.leaveRoom(userId.toString(), `group:${group._id}`);

    return { success: true };
  } finally {
    await session.endSession();
  }
};

export const settleUpGroup = async (
  fromUserId,
  groupId,
  { toUserId, amount },
) => {
  const requestedAmountPaise = rupeesToPaise(amount);

  if (!toUserId || requestedAmountPaise <= 0) {
    throw new ApiError(400, "Invalid settlement data");
  }

  // 1. Fetch group and validate membership.
  const group = await Group.findOne({ _id: groupId, isActive: true });

  if (!group) {
    throw new ApiError(404, "Group not found or has been deleted");
  }

  const fromMember = group.members.some(
    (member) => member.toString() === fromUserId.toString(),
  );

  const toMember = group.members.some(
    (member) => member.toString() === toUserId.toString(),
  );

  if (!fromMember || !toMember) {
    throw new ApiError(
      403,
      "Access denied. Both users must be members of the group",
    );
  }

  // 2. Verify the current group recommendation.
  const balancesSummary = await calculateGroupBalances(fromUserId, groupId);

  const recommendation = balancesSummary.settlements.find(
    (settlement) =>
      settlement.from._id.toString() === fromUserId.toString() &&
      settlement.to._id.toString() === toUserId.toString(),
  );

  if (!recommendation) {
    throw new ApiError(
      400,
      "You do not owe this user according to current group balances",
    );
  }

  const recommendationAmountPaise = rupeesToPaise(
    String(recommendation.amount),
  );

  // Group settlements must be full settlements.
  if (requestedAmountPaise !== recommendationAmountPaise) {
    throw new ApiError(
      400,
      `Full group settlement required. Outstanding amount is ₹${formatRupees(recommendationAmountPaise)}`,
    );
  }

  const { default: Settlement } =
    await import("../../models/Settlement.model.js");

  const session = await mongoose.startSession();
  let settlement;
  const notificationsToEmit = [];

  try {
    await session.withTransaction(async () => {
      notificationsToEmit.length = 0;

      // 3. Prevent duplicate pending requests in this group and direction.
      const existingPending = await Settlement.findOne({
        from: fromUserId,
        to: toUserId,
        group: groupId,
        status: "pending",
      }).session(session);

      if (existingPending) {
        throw new ApiError(
          400,
          "You already have a pending settlement with this member in this group",
        );
      }

      // 4. Fetch eligible expenses in this group only.
      const eligibleExpenses = await Expense.find(activeExpenseFilter({
        group: groupId,
        paidBy: toUserId,
        "splits.user": fromUserId,
      })).session(session);

      // 5. Fetch accepted settlements between these two members.
      const acceptedSettlements = await Settlement.find({
        status: "accepted",
        $or: [
          { from: fromUserId, to: toUserId },
          { from: toUserId, to: fromUserId },
        ],
      }).session(session);

      // 6. Keep only settlements with explicit allocations
      // referencing eligible expenses in this group.
      const eligibleExpenseIds = new Set(
        eligibleExpenses.map((expense) => expense._id.toString()),
      );

      const allocationAwareSettlements = acceptedSettlements.filter(
        (settlement) =>
          Array.isArray(settlement.allocations) &&
          settlement.allocations.length > 0 &&
          settlement.allocations.some((allocation) => {
            const expenseId = allocation.expense?._id
              ? allocation.expense._id.toString()
              : allocation.expense?.toString();

            return eligibleExpenseIds.has(expenseId);
          }),
      );

      // 7. Calculate existing allocations for this pair and group.
      const allocationMap = allocateSettlementsFIFO(
        fromUserId.toString(),
        toUserId.toString(),
        eligibleExpenses,
        allocationAwareSettlements,
      );

      const sortedExpenses = [...eligibleExpenses].sort((a, b) => {
        const timeA = new Date(a.date || a.createdAt).getTime();
        const timeB = new Date(b.date || b.createdAt).getTime();
        return timeA - timeB;
      });

      const allocations = [];
      let eligibleOutstandingPaise = 0;

      for (const expense of sortedExpenses) {
        const split = expense.splits.find(
          (item) =>
            item.user.toString() === fromUserId.toString() &&
            item.status === "accepted",
        );

        if (!split) continue;

        const existingAllocation = allocationMap[expense._id.toString()];

        const remainingAmountPaise = existingAllocation
          ? existingAllocation.remainingAmountPaise
          : split.amountPaise;

        if (remainingAmountPaise > 0) {
          eligibleOutstandingPaise = sum([
            eligibleOutstandingPaise,
            remainingAmountPaise,
          ]);

          allocations.push({
            expense: expense._id,
            amountPaise: remainingAmountPaise,
          });
        }
      }

      // 8. Verify that the group recommendation matches actual pair debt.
      if (eligibleOutstandingPaise !== recommendationAmountPaise) {
        throw new ApiError(
          400,
          `This group recommendation cannot be mapped exactly to eligible expenses between these members. Eligible direct debt: ₹${formatRupees(eligibleOutstandingPaise)}. No settlement was created.`,
        );
      }

      if (eligibleOutstandingPaise !== requestedAmountPaise) {
        throw new ApiError(
          400,
          "The requested amount does not match the eligible outstanding expenses",
        );
      }

      if (allocations.length === 0) {
        throw new ApiError(
          400,
          "No eligible outstanding expenses found for this settlement",
        );
      }

      // 9. Lock allocated expenses in deterministic order.
      const sortedExpenseIds = allocations
        .map((allocation) => allocation.expense)
        .sort((a, b) => a.toString().localeCompare(b.toString()));

      for (const expenseId of sortedExpenseIds) {
        const lockedExpense = await Expense.findOneAndUpdate(
          activeExpenseFilter({ _id: expenseId }),
          { $inc: { settlementLockVersion: 1 } },
          { new: true, session },
        );

        if (!lockedExpense) {
          throw new ApiError(
            409,
            "An expense changed while creating the settlement. Please retry.",
          );
        }
      }

      // 10. Create settlement with exact allocations.
      const expenseIds = allocations.map((allocation) => allocation.expense);

      settlement = new Settlement({
        from: fromUserId,
        to: toUserId,
        amountPaise: eligibleOutstandingPaise,
        currency: "INR",
        status: "pending",
        group: groupId,
        expenses: expenseIds,
        allocations,
      });

      await settlement.save({ session });

      // 11. Create notification within the transaction.
      const sender = await User.findById(fromUserId)
        .select("name")
        .session(session);

      const senderName = sender?.name || "Someone";

      const notification = new Notification({
        recipient: toUserId,
        sender: fromUserId,
        settlement: settlement._id,
        type: "settlement_request",
        message: `${senderName} sent you a group settlement request of ₹${formatRupees(settlement.amountPaise)} for "${group.name}"`,
      });

      await notification.save({ session });
      notificationsToEmit.push(notification);
    });
  } finally {
    await session.endSession();
  }

  await Promise.all(notificationsToEmit.map(emitNotificationCreated));

  // 10. Emit socket event only after successful transaction commit.
  if (settlement) {
    socketManager.sendToUser(
      toUserId.toString(),
      "settlement_request",
      serializeSettlement(settlement),
    );
  }

  return settlement;
};
