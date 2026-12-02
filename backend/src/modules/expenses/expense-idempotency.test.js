import mongoose from "mongoose";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  expenses: [],
  nextId: 1,
  transactionCommits: 0,
  simultaneousLookups: false,
  lookupCount: 0,
  releaseLookups: null,
}));

const mocks = vi.hoisted(() => ({
  expenseCreate: vi.fn(),
  expenseFindOne: vi.fn(),
  expenseFindOneAndUpdate: vi.fn(),
  revisionCreate: vi.fn(),
  friendshipFindOne: vi.fn(),
  userFindById: vi.fn(),
  notificationCreate: vi.fn(),
  emitNotificationCreated: vi.fn(),
  sendToUser: vi.fn(),
  incrementDashboardVersions: vi.fn(),
}));

vi.mock("../../models/Expense.model.js", () => ({
  default: {
    create: mocks.expenseCreate,
    findOne: mocks.expenseFindOne,
    findOneAndUpdate: mocks.expenseFindOneAndUpdate,
  },
}));

vi.mock("../../models/ExpenseRevision.model.js", () => ({
  default: { create: mocks.revisionCreate },
}));

vi.mock("../../models/Friendship.model.js", () => ({
  default: { findOne: mocks.friendshipFindOne },
}));

vi.mock("../../models/User.model.js", () => ({
  default: { findById: mocks.userFindById },
}));

vi.mock("../../models/Notification.model.js", () => ({
  default: { create: mocks.notificationCreate },
}));

vi.mock("../../socket/socketManager.js", () => ({
  socketManager: { sendToUser: mocks.sendToUser },
}));

vi.mock("../notifications/notification.delivery.js", () => ({
  emitNotificationCreated: mocks.emitNotificationCreated,
}));

vi.mock("../../utils/dashboardVersion.js", () => ({
  incrementDashboardVersions: mocks.incrementDashboardVersions,
}));

import { createExpense } from "./expense.service.js";

const payerId = "64a000000000000000000001";
const friendId = "64a000000000000000000002";

const findExpense = (filter) =>
  state.expenses.find(
    (expense) =>
      expense.paidBy.toString() === filter.paidBy.toString() &&
      expense.clientRequestId === filter.clientRequestId,
  ) || null;

const makeQuery = (filter) => ({
  session: vi.fn(async () => {
    if (state.simultaneousLookups) {
      state.lookupCount += 1;
      if (state.lookupCount === 2) {
        state.releaseLookups();
      }
      await state.lookupsReady;
      return null;
    }
    return findExpense(filter);
  }),
  then: (resolve, reject) =>
    Promise.resolve(findExpense(filter)).then(resolve, reject),
});

const makeSession = () => ({
  withTransaction: vi.fn(async (callback) => {
    const result = await callback();
    state.transactionCommits += 1;
    return result;
  }),
  endSession: vi.fn(),
});

const request = (overrides = {}) => ({
  paidBy: payerId,
  totalAmount: 10,
  splits: [{ user: friendId, amount: 5 }],
  description: "Lunch",
  clientRequestId: "modal-request-1",
  ...overrides,
});

describe("expense creation idempotency", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.expenses = [];
    state.nextId = 1;
    state.transactionCommits = 0;
    state.simultaneousLookups = false;
    state.lookupCount = 0;
    vi.spyOn(mongoose, "startSession").mockImplementation(async () =>
      makeSession(),
    );
    mocks.expenseFindOne.mockImplementation((filter) => makeQuery(filter));
    mocks.expenseCreate.mockImplementation(async ([payload]) => {
      if (
        payload.clientRequestId &&
        findExpense({
          paidBy: payload.paidBy,
          clientRequestId: payload.clientRequestId,
        })
      ) {
        const duplicate = new Error("duplicate key");
        duplicate.code = 11000;
        throw duplicate;
      }
      const document = { ...payload, _id: `expense-${state.nextId++}` };
      state.expenses.push(document);
      return [document];
    });
    mocks.expenseFindOneAndUpdate.mockImplementation(
      async (filter, update) => {
        const expense = state.expenses.find(
          (item) => item._id === filter._id && item.deletedAt == null,
        );
        if (!expense) return null;
        expense.revisionCount = (expense.revisionCount || 0) + 1;
        return expense;
      },
    );
    mocks.friendshipFindOne.mockReturnValue({
      session: vi.fn().mockResolvedValue({ _id: "friendship" }),
      then: (resolve, reject) =>
        Promise.resolve({ _id: "friendship" }).then(resolve, reject),
    });
    mocks.userFindById.mockReturnValue({
      select: vi.fn().mockResolvedValue({ name: "Payer" }),
    });
    mocks.notificationCreate.mockImplementation(async () => {
      expect(state.transactionCommits).toBeGreaterThan(0);
      return { _id: "notification-id" };
    });
    mocks.emitNotificationCreated.mockResolvedValue(undefined);
    mocks.incrementDashboardVersions.mockResolvedValue(undefined);
    mocks.revisionCreate.mockResolvedValue([]);
  });

  it("returns the same expense for a retry without sending notifications twice", async () => {
    const first = await createExpense(request());
    const retry = await createExpense(request());

    expect(retry._id).toBe(first._id);
    expect(state.expenses).toHaveLength(1);
    expect(mocks.revisionCreate).toHaveBeenCalledTimes(1);
    expect(mocks.notificationCreate).toHaveBeenCalledTimes(1);
    expect(mocks.sendToUser).toHaveBeenCalledTimes(2);
  });

  it("returns 409 when an idempotency key is reused with a different payload", async () => {
    await createExpense(request());

    await expect(
      createExpense(request({ description: "Different lunch" })),
    ).rejects.toMatchObject({ status: 409 });
    expect(state.expenses).toHaveLength(1);
    expect(mocks.revisionCreate).toHaveBeenCalledTimes(1);
    expect(mocks.notificationCreate).toHaveBeenCalledTimes(1);
  });

  it("keeps creating separate expenses when no idempotency key is supplied", async () => {
    const first = await createExpense(request({ clientRequestId: undefined }));
    const second = await createExpense(request({ clientRequestId: undefined }));

    expect(first._id).not.toBe(second._id);
    expect(state.expenses).toHaveLength(2);
    expect(mocks.revisionCreate).toHaveBeenCalledTimes(2);
  });

  it("recovers a concurrent duplicate-key race by returning the existing expense", async () => {
    state.simultaneousLookups = true;
    state.lookupsReady = new Promise((resolve) => {
      state.releaseLookups = resolve;
    });

    const results = await Promise.all([
      createExpense(request()),
      createExpense(request()),
    ]);

    expect(results[0]._id).toBe(results[1]._id);
    expect(state.expenses).toHaveLength(1);
    expect(mocks.revisionCreate).toHaveBeenCalledTimes(1);
    expect(mocks.notificationCreate).toHaveBeenCalledTimes(1);
  });
});
