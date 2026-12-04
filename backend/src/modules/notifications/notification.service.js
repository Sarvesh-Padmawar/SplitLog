import Notification from "../../models/Notification.model.js";
import Settlement from "../../models/Settlement.model.js";
import { socketManager } from "../../socket/socketManager.js";
import {
  getPaginationParams,
  buildPaginationMeta,
  buildPaginatedResponse,
} from "../../utils/pagination.js";
import { ApiError } from "../../utils/ApiError.js";
import { serializeMoneyPayload } from "../../utils/moneySerialization.js";
import mongoose from "mongoose";
import { incrementDashboardVersions } from "../../utils/dashboardVersion.js";
import {
  incrementGroupBalanceVersion,
  logGroupBalanceInvalidation,
} from "../../utils/groupBalanceVersion.js";
import { activeExpenseFilter } from "../../utils/expenseRevisions.js";
import { serializeGroupMembership } from "../../utils/groupMembers.js";
/**
 * Fetches the paginated list of notifications and aggregates total unread badge counts.
 */
export const fetchNotificationsList = async ({ userId, queryParams }) => {
  const { page, limit, skip } = getPaginationParams(queryParams);

  const query = { recipient: userId };

  const totalItems = await Notification.countDocuments(query);

  const notifications = await Notification.find(query)
    .populate("sender", "name username avatar")
    .populate({
      path: "expense",
      match: activeExpenseFilter(),
      select: "totalPaise currency description category",
    })
    .populate("settlement", "amountPaise currency status from to")
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(limit);

  const unreadCount = await Notification.countDocuments({
    recipient: userId,
    read: false,
  });

  const meta = buildPaginationMeta(totalItems, page, limit);
  const response = buildPaginatedResponse(
    notifications.map(serializeMoneyPayload),
    meta,
  );

  return {
    ...response,
    unreadCount,
  };
};

/**
 * Marks a single notification as read.
 */
export const updateNotificationRead = async ({ userId, notificationId }) => {
  const notification = await Notification.findOneAndUpdate(
    { _id: notificationId, recipient: userId },
    { read: true },
    { new: true }
  );

  if (!notification) {
    throw new ApiError(404, "Notification not found");
  }

  // Emit socket event to the recipient
  socketManager.sendToUser(userId.toString(), "notification_read", { notificationId });

  return notification;
};

/**
 * Marks all unread notifications of the user as read.
 */
export const updateAllNotificationsRead = async ({ userId }) => {
  await Notification.updateMany(
    { recipient: userId, read: false },
    { read: true }
  );

  // Emit socket event to the user
  socketManager.sendToUser(userId.toString(), "notification_all_read");

  return { success: true };
};

/**
 * Atomically responds to a settlement request from within a notification.
 * Mutates both Settlement status and Notification read state.
 */
export const processSettlementResponse = async ({
  userId,
  notificationId,
  status,
}) => {
  if (!["accepted", "rejected"].includes(status)) {
    throw new ApiError(400, "Status must be either accepted or rejected");
  }

  const session = await mongoose.startSession();

  let settlement;
  let groupBalanceVersion;

  try {
    await session.withTransaction(async () => {
      // 1. Find the notification belonging to this user.
      const notification = await Notification.findOne({
        _id: notificationId,
        recipient: userId,
        type: "settlement_request",
      }).session(session);

      if (!notification) {
        throw new ApiError(404, "Notification not found");
      }

      if (notification.read) {
        throw new ApiError(400, "Already responded");
      }

      // 2. Atomically transition the settlement from pending.
      settlement = await Settlement.findOneAndUpdate(
        {
          _id: notification.settlement,
          to: userId,
          status: "pending",
        },
        {
          $set: { status },
        },
        {
          new: true,
          runValidators: true,
          session,
        }
      );

      if (!settlement) {
        const existingSettlement = await Settlement.findById(
          notification.settlement
        ).session(session);

        if (!existingSettlement) {
          throw new ApiError(404, "Settlement not found");
        }

        if (existingSettlement.to.toString() !== userId.toString()) {
          throw new ApiError(403, "Unauthorized action");
        }

        throw new ApiError(
          400,
          `Settlement already ${existingSettlement.status}`
        );
      }

      // 3. Mark notification as read in the same transaction.
      notification.read = true;
      await notification.save({ session });

      // 4. Invalidate both dashboard caches only on acceptance.
      // 4. Invalidate dashboard and group balance caches on acceptance.
      if (status === "accepted") {
        await incrementDashboardVersions(
          [settlement.from, settlement.to],
          session
        );

        if (settlement.group) {
          groupBalanceVersion = await incrementGroupBalanceVersion(
            settlement.group,
            session
          );
        }
      }
    });
  } finally {
    await session.endSession();
  }

  if (groupBalanceVersion !== undefined) {
    logGroupBalanceInvalidation(settlement.group, groupBalanceVersion);
  }

  // 5. Emit socket event only after successful commit.
  socketManager.sendToUser(userId.toString(), "notification_read", {
    notificationId,
  });

  // 6. Preserve group settlement update behavior.
  if (settlement.group) {
    try {
      const { default: Group } = await import("../../models/Group.model.js");

      const group = await Group.findOne({
        _id: settlement.group,
        isActive: true,
      }).populate("members.user", "name username email");

      if (group) {
        socketManager.sendToRoom(
          `group:${settlement.group}`,
          "group_updated",
          serializeGroupMembership(group)
        );
      }
    } catch (err) {
      console.error(
        "[NotificationService] Failed to emit group_updated on settlement response:",
        err
      );
    }
  }

  return settlement;
};
