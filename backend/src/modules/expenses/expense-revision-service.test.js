import mongoose from "mongoose";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  expense: null,
  transactionCommitted: false,
}));

const mocks = vi.hoisted(() => ({
  friendshipFindOne: vi.fn(),
  settlementExists: vi.fn(),
  expenseCreate: vi.fn(),
  expenseFindOne: vi.fn(),
  expenseFindById: vi.fn(),
  expenseFindOneAndUpdate: vi.fn(),
  expenseUpdateOne: vi.fn(),
  expenseDeleteOne: vi.fn(),
  settlementUpdateMany: vi.fn(),
  revisionCreate: vi.fn(),
  userFindById: vi.fn(),
  notificationCreate: vi.fn(),
  notificationFindOne: vi.fn(),
  emitNotificationCreated: vi.fn(),
  sendToUser: vi.fn(),
  sendToRoom: vi.fn(),
  incrementDashboardVersions: vi.fn(),
  incrementGroupBalanceVersion: vi.fn(),
  logGroupBalanceInvalidation: vi.fn(),
}));

vi.mock("../../models/Friendship.model.js", () => ({
  default: { findOne: mocks.friendshipFindOne },
}));

vi.mock("../../models/Settlement.model.js", () => ({
  default: {
    exists: mocks.settlementExists,
    updateMany: mocks.settlementUpdateMany,
  },
}));

vi.mock("../../models/Expense.model.js", () => ({
  default: {
    create: mocks.expenseCreate,
    findOne: mocks.expenseFindOne,
    findById: mocks.expenseFindById,
    findOneAndUpdate: mocks.expenseFindOneAndUpdate,
    updateOne: mocks.expenseUpdateOne,
    deleteOne: mocks.expenseDeleteOne,
  },
}));

vi.mock("../../models/ExpenseRevision.model.js", () => ({
  default: { create: mocks.revisionCreate },
}));

vi.mock("../../models/User.model.js", () => ({
  default: { findById: mocks.userFindById },
}));

vi.mock("../../models/Notification.model.js", () => ({
  default: {
    create: mocks.notificationCreate,
    findOne: mocks.notificationFindOne,
  },
}));

vi.mock("../../socket/socketManager.js", () => ({
  socketManager: {
    sendToUser: mocks.sendToUser,
    sendToRoom: mocks.sendToRoom,
  },
}));

vi.mock("../notifications/notification.delivery.js", () => ({
  emitNotificationCreated: mocks.emitNotificationCreated,
}));

vi.mock("../../utils/dashboardVersion.js", () => ({
  incrementDashboardVersions: mocks.incrementDashboardVersions,
}));

vi.mock("../../utils/groupBalanceVersion.js", () => ({
  incrementGroupBalanceVersion: mocks.incrementGroupBalanceVersion,
  logGroupBalanceInvalidation: mocks.logGroupBalanceInvalidation,
}));

import {
  createExpense,
  removeExpense,
  updateExpense,
} from "./expense.service.js";

const payerId = "64a000000000000000000001";
const friendId = "64a000000000000000000002";
const expenseId = "64a000000000000000000003";
const expenseDate = new Date("2026-01-02T03:04:05.000Z");

const makeExpense = (revisionCount = 1) => ({
  _id: expenseId,
  paidBy: payerId,
  group: null,
  totalPaise: 1000,
  currency: "INR",
  category: "food",
  description: "Lunch",
  location: "",
  date: expenseDate,
  revisionCount,
  deletedAt: null,
  splits: [
    { user: payerId, amountPaise: 500, status: "accepted" },
    { user: friendId, amountPaise: 500, status: "pending" },
  ],
  save: vi.fn().mockResolvedValue(undefined),
});

const makeSession = () => ({
  withTransaction: vi.fn(async (callback) => {
    const result = await callback();
    state.transactionCommitted = true;
    return result;
  }),
  endSession: vi.fn(),
});

const makeSessionQuery = (result) => ({
  session: vi.fn().mockResolvedValue(result),
});

const installExpenseRead = () => {
  mocks.expenseFindById.mockReturnValue(makeSessionQuery(state.expense));
};

describe("expense revision service behavior", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.expense = makeExpense();
    state.transactionCommitted = false;
    vi.spyOn(mongoose, "startSession").mockResolvedValue(makeSession());

    mocks.friendshipFindOne.mockReturnValue(makeSessionQuery({ _id: "friendship" }));
    mocks.settlementExists.mockReturnValue(makeSessionQuery(null));
    mocks.expenseFindOne.mockImplementation((filter) =>
      makeSessionQuery(state.expense),
    );
    mocks.expenseUpdateOne.mockResolvedValue({ modifiedCount: 1 });
    mocks.expenseFindOneAndUpdate.mockImplementation(async (filter, update) => {
      if (update.$inc?.revisionCount) {
        state.expense.revisionCount += update.$inc.revisionCount;
      }
      if (update.$set) Object.assign(state.expense, update.$set);
      return state.expense;
    });
    mocks.expenseDeleteOne.mockResolvedValue({ deletedCount: 1 });
    mocks.settlementUpdateMany.mockResolvedValue({ modifiedCount: 0 });
    mocks.revisionCreate.mockResolvedValue([]);
    mocks.userFindById.mockReturnValue({
      select: vi.fn().mockResolvedValue({ name: "Payer" }),
    });
    mocks.notificationCreate.mockResolvedValue({ _id: "notification-id" });
    mocks.notificationFindOne.mockResolvedValue(null);
    mocks.emitNotificationCreated.mockResolvedValue(undefined);
    mocks.incrementDashboardVersions.mockResolvedValue(undefined);
    mocks.incrementGroupBalanceVersion.mockResolvedValue(1);
    mocks.logGroupBalanceInvalidation.mockImplementation(() => {});
    installExpenseRead();
  });

  it("writes revision 1 in the creation transaction", async () => {
    const createdExpense = makeExpense(0);
    createdExpense._id = expenseId;
    state.expense = createdExpense;
    mocks.expenseCreate.mockResolvedValue([createdExpense]);

    await createExpense({
      paidBy: payerId,
      totalAmount: 10,
      description: "Lunch",
      location: "",
      category: "food",
      splits: [
        { user: payerId, amount: 5 },
        { user: friendId, amount: 5 },
      ],
    });

    expect(mocks.revisionCreate).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          expenseId,
          revisionNumber: 1,
          action: "created",
          actor: payerId,
          before: null,
          after: expect.objectContaining({
            totalPaise: 1000,
            description: "Lunch",
          }),
        }),
      ],
      { session: expect.any(Object) },
    );
    expect(state.transactionCommitted).toBe(true);
  });

  it("writes revision 2 with before and after snapshots for an edit", async () => {
    await updateExpense({
      userId: payerId,
      expenseId,
      totalAmount: 12,
      description: "Lunch updated",
      location: "",
      category: "food",
      date: expenseDate,
      splits: [
        { user: payerId, amount: 6 },
        { user: friendId, amount: 6 },
      ],
    });

    expect(mocks.revisionCreate).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          expenseId,
          revisionNumber: 2,
          action: "edited",
          actor: payerId,
          before: expect.objectContaining({ totalPaise: 1000 }),
          after: expect.objectContaining({
            totalPaise: 1200,
            description: "Lunch updated",
          }),
        }),
      ],
      { session: expect.any(Object) },
    );
  });

  it("does not write revisions or notifications for a no-op edit", async () => {
    await updateExpense({
      userId: payerId,
      expenseId,
      totalAmount: 10,
      description: "Lunch",
      location: "",
      category: "food",
      date: expenseDate,
      splits: [
        { user: payerId, amount: 5 },
        { user: friendId, amount: 5 },
      ],
    });

    expect(mocks.revisionCreate).not.toHaveBeenCalled();
    expect(mocks.notificationCreate).not.toHaveBeenCalled();
    expect(state.expense.save).not.toHaveBeenCalled();
  });

  it("soft-deletes with revision 3 and never physically removes the expense", async () => {
    state.expense = makeExpense(2);
    installExpenseRead();

    await removeExpense({ userId: payerId, expenseId });

    expect(mocks.expenseDeleteOne).not.toHaveBeenCalled();
    expect(mocks.expenseFindOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ _id: expenseId, deletedAt: null }),
      expect.objectContaining({
        $inc: { revisionCount: 1 },
        $set: expect.objectContaining({
          deletedAt: expect.any(Date),
          deletedBy: payerId,
        }),
      }),
      expect.objectContaining({ new: true, session: expect.any(Object) }),
    );
    expect(mocks.revisionCreate).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          expenseId,
          revisionNumber: 3,
          action: "deleted",
          actor: payerId,
          before: expect.objectContaining({ totalPaise: 1000 }),
          after: null,
        }),
      ],
      { session: expect.any(Object) },
    );
  });

  it("does not create another revision or notification for an idempotent replay", async () => {
    const existing = makeExpense();
    mocks.expenseFindOne.mockReturnValue(makeSessionQuery(existing));

    await createExpense({
      paidBy: payerId,
      totalAmount: 10,
      description: "Lunch",
      location: "",
      category: "food",
      splits: [
        { user: payerId, amount: 5 },
        { user: friendId, amount: 5 },
      ],
      clientRequestId: "request-key",
    });

    expect(mocks.expenseCreate).not.toHaveBeenCalled();
    expect(mocks.revisionCreate).not.toHaveBeenCalled();
    expect(mocks.notificationCreate).not.toHaveBeenCalled();
  });
});
