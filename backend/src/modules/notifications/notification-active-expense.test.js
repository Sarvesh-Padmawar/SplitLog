import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  sendToUser: vi.fn(),
}));

vi.mock("../../socket/socketManager.js", () => ({
  socketManager: { sendToUser: mocks.sendToUser },
}));

import { emitNotificationCreated } from "./notification.delivery.js";

describe("notification expense population", () => {
  it("does not populate a tombstoned expense into socket notifications", async () => {
    let populatePaths;
    const notification = {
      recipient: "recipient-id",
      populate: vi.fn(async (paths) => {
        populatePaths = paths;
        return notification;
      }),
    };

    await emitNotificationCreated(notification);

    expect(populatePaths).toContainEqual(
      expect.objectContaining({
        path: "expense",
        match: { deletedAt: null },
      }),
    );
    expect(mocks.sendToUser).toHaveBeenCalledOnce();
  });
});
