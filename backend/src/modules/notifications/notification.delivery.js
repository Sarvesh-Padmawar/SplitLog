import { socketManager } from "../../socket/socketManager.js";

export const emitNotificationCreated = async (notification) => {
  try {
    const populated = await notification.populate([
      { path: "sender", select: "name username" },
      { path: "expense", select: "totalAmount description category" },
      { path: "settlement", select: "amount status from to" },
    ]);

    socketManager.sendToUser(
      notification.recipient.toString(),
      "notification_created",
      populated,
    );
  } catch (error) {
    console.error("[NotificationDelivery] Error emitting notification:", error);
  }
};
