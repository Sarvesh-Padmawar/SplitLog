import mongoose from "mongoose";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  friendshipFindOne: vi.fn(),
  settlementFindOne: vi.fn(),
  settlementFind: vi.fn(),
  expenseFind: vi.fn(),
  calculateFriendBalance: vi.fn(),
}));

vi.mock("../../models/Friendship.model.js", () => ({
  default: { findOne: mocks.friendshipFindOne },
}));

vi.mock("../../models/Settlement.model.js", () => ({
  default: {
    findOne: mocks.settlementFindOne,
    find: mocks.settlementFind,
  },
}));

vi.mock("../../models/Expense.model.js", () => ({
  default: { find: mocks.expenseFind },
}));

vi.mock("../../utils/balanceUtils.js", () => ({
  calculateFriendBalance: mocks.calculateFriendBalance,
  allocateSettlementsFIFO: vi.fn(),
}));

import { initiateSettlement } from "./settlement.service.js";

const from = "aaaaaaaaaaaaaaaaaaaaaaaa";
const friendId = "bbbbbbbbbbbbbbbbbbbbbbbb";

const sessionQuery = (result) => ({
  session: vi.fn().mockResolvedValue(result),
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(mongoose, "startSession").mockResolvedValue({
    withTransaction: vi.fn(async (callback) => callback()),
    endSession: vi.fn(),
  });
  mocks.friendshipFindOne.mockReturnValue(sessionQuery({ _id: "friendship" }));
  mocks.settlementFindOne.mockReturnValue(sessionQuery(null));
  mocks.settlementFind.mockReturnValue(sessionQuery([]));
  mocks.expenseFind.mockReturnValue(sessionQuery([]));
  mocks.calculateFriendBalance.mockReturnValue({ youOwe: 0, theyOwe: 0 });
});

describe("settlement validation reads", () => {
  it("uses only active expenses when validating an outstanding balance", async () => {
    await expect(
      initiateSettlement({ from, friendId, amount: 10 }),
    ).rejects.toMatchObject({
      status: 400,
      message: "No outstanding balance to settle",
    });

    expect(mocks.expenseFind).toHaveBeenCalledWith(
      expect.objectContaining({ deletedAt: null }),
    );
  });
});
