import mongoose from "mongoose";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  inTransaction: false,
  transactionCommitted: false,
  expense: null,
  notification: null,
  notificationReadInTransaction: false,
}));

const mocks = vi.hoisted(() => ({
  expenseFindOneAndUpdate: vi.fn(),
  expenseFindOne: vi.fn(),
  expenseFindById: vi.fn(),
  revisionCreate: vi.fn(),
  notificationFindOneAndUpdate: vi.fn(),
  socketSendToUser: vi.fn(),
  socketSendToRoom: vi.fn(),
  incrementDashboardVersions: vi.fn(),
  incrementGroupBalanceVersion: vi.fn(),
  logGroupBalanceInvalidation: vi.fn(),
}));

vi.mock("../../models/Expense.model.js", () => ({
  default: {
    findOneAndUpdate: mocks.expenseFindOneAndUpdate,
    findOne: mocks.expenseFindOne,
    findById: mocks.expenseFindById,
  },
}));

vi.mock("../../models/ExpenseRevision.model.js", () => ({
  default: { create: mocks.revisionCreate },
}));

vi.mock("../../models/User.model.js", () => ({
  default: { findById: vi.fn() },
}));

vi.mock("../../socket/socketManager.js", () => ({
  socketManager: {
    sendToUser: (...args) => mocks.socketSendToUser(...args),
    sendToRoom: (...args) => mocks.socketSendToRoom(...args),
  },
}));

vi.mock("../../utils/dashboardVersion.js", () => ({
  incrementDashboardVersions: mocks.incrementDashboardVersions,
}));

vi.mock("../../utils/groupBalanceVersion.js", () => ({
  incrementGroupBalanceVersion: mocks.incrementGroupBalanceVersion,
  logGroupBalanceInvalidation: mocks.logGroupBalanceInvalidation,
}));

import Notification from "../../models/Notification.model.js";
import { respondToExpenseSplit } from "./expense.service.js";

const makeSession = () => ({
  withTransaction: vi.fn(async (callback) => {
    state.inTransaction = true;
    try {
      const result = await callback();
      state.transactionCommitted = true;
      return result;
    } finally {
      state.inTransaction = false;
    }
  }),
  endSession: vi.fn(),
});

describe("responding to an expense split", () => {
  const userId = "64a000000000000000000001";
  const payerId = "64a000000000000000000002";
  const expenseId = "64a000000000000000000003";

  beforeEach(() => {
    vi.restoreAllMocks();
    state.inTransaction = false;
    state.transactionCommitted = false;
    state.notificationReadInTransaction = false;
    state.expense = {
      _id: expenseId,
      paidBy: payerId,
      group: null,
      totalPaise: 100,
      currency: "INR",
      category: "other",
      description: "Test",
      date: new Date("2026-01-01T00:00:00.000Z"),
      revisionCount: 0,
      splits: [{ user: userId, status: "pending" }],
    };
    state.notification = {
      _id: "64a000000000000000000004",
      recipient: userId,
      expense: expenseId,
      read: false,
    };

    vi.spyOn(mongoose, "startSession").mockResolvedValue(makeSession());

    mocks.expenseFindOneAndUpdate.mockImplementation(async (_filter, update) => {
      if (update.$inc?.revisionCount) {
        state.expense.revisionCount += update.$inc.revisionCount;
        return state.expense;
      }
      const split = state.expense.splits.find(
        (item) => item.user === userId && item.status === "pending",
      );
      if (!split) return null;
      split.status = "accepted";
      return state.expense;
    });
    mocks.expenseFindOne.mockImplementation((filter) => ({
      session: vi.fn().mockResolvedValue(
        filter.splits ? state.expense.splits.some((split) =>
          split.user === userId && split.status === "pending",
        ) ? state.expense : null : state.expense,
      ),
    }));
    mocks.expenseFindById.mockReturnValue({
      session: vi.fn().mockResolvedValue(state.expense),
    });
    mocks.notificationFindOneAndUpdate.mockImplementation(
      async (filter, update, options) => {
        state.notificationReadInTransaction =
          state.inTransaction && options.session !== undefined;
        if (
          filter.recipient !== userId ||
          filter.expense !== expenseId ||
          filter.read !== false
        ) {
          return null;
        }
        state.notification.read = update.read;
        return state.notification;
      },
    );
    vi.spyOn(Notification, "findOneAndUpdate").mockImplementation(
      (...args) => mocks.notificationFindOneAndUpdate(...args),
    );
    mocks.incrementDashboardVersions.mockResolvedValue(undefined);
    mocks.revisionCreate.mockResolvedValue([]);
  });

  it("marks the matching recipient notification read in the split transaction", async () => {
    await respondToExpenseSplit({ userId, expenseId, status: "accepted" });

    expect(state.notification.read).toBe(true);
    expect(state.notificationReadInTransaction).toBe(true);
    expect(mocks.notificationFindOneAndUpdate).toHaveBeenCalledTimes(1);
    expect(mocks.notificationFindOneAndUpdate).toHaveBeenCalledWith(
      {
        recipient: userId,
        expense: expenseId,
        type: "split_request_pending",
        read: false,
      },
      { read: true },
      expect.objectContaining({ session: expect.any(Object), new: true }),
    );
  });

  it("preserves the existing 400 on repeat without updating the notification again", async () => {
    await respondToExpenseSplit({ userId, expenseId, status: "accepted" });

    await expect(
      respondToExpenseSplit({ userId, expenseId, status: "accepted" }),
    ).rejects.toMatchObject({
      status: 400,
      message: "Split already accepted",
    });
    expect(mocks.notificationFindOneAndUpdate).toHaveBeenCalledTimes(1);
  });
});
