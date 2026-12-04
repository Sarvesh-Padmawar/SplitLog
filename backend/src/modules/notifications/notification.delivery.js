import { socketManager } from "../../socket/socketManager.js";
import { serializeMoneyPayload } from "../../utils/moneySerialization.js";
import { activeExpenseFilter } from "../../utils/expenseRevisions.js";

export const emitNotificationCreated = async (notification) => {
  try {
    const populated = await notification.populate([
      { path: "sender", select: "name username" },
      {
        path: "expense",
        match: activeExpenseFilter(),
        select: "totalPaise currency description category",
      },
      { path: "settlement", select: "amountPaise currency status from to" },
    ]);

    socketManager.sendToUser(
      notification.recipient.toString(),
      "notification_created",
      serializeMoneyPayload(populated),
    );
  } catch (error) {
    console.error("[NotificationDelivery] Error emitting notification:", error);
  }
};
