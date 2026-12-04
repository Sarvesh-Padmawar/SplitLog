import mongoose from "mongoose";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../utils/ApiError.js";

const state = vi.hoisted(() => ({
  transactionCommitted: false,
  expenseDocument: null,
}));

const mocks = vi.hoisted(() => ({
  friendshipFindOne: vi.fn(),
  groupFindOne: vi.fn(),
  settlementExists: vi.fn(),
  expenseCreate: vi.fn(),
  expenseFindById: vi.fn(),
  expenseFindOne: vi.fn(),
  expenseFindOneAndUpdate: vi.fn(),
  expenseUpdateOne: vi.fn(),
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

vi.mock("../../models/Group.model.js", () => ({
  default: { findOne: mocks.groupFindOne },
}));

vi.mock("../../models/Settlement.model.js", () => ({
  default: { exists: mocks.settlementExists },
}));

vi.mock("../../models/Expense.model.js", () => ({
  default: {
    create: mocks.expenseCreate,
    findById: mocks.expenseFindById,
    findOne: mocks.expenseFindOne,
    findOneAndUpdate: mocks.expenseFindOneAndUpdate,
    updateOne: mocks.expenseUpdateOne,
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

import { createGroupExpense } from "../group/group.service.js";
import { updateExpense } from "./expense.service.js";
import { buildSplits } from "./expense.utils.js";
import { rupeesToPaise } from "./expenseMoney.js";
import { validateAddExpenseInput } from "./expense.validators.js";
import { validateCreateGroupExpense } from "../group/group.validators.js";

const payerId = "64a000000000000000000001";
const friendOneId = "64a000000000000000000002";
const friendTwoId = "64a000000000000000000003";
const groupId = "64a000000000000000000004";
const expenseId = "64a000000000000000000005";

const makeQuery = (value) => ({
  session: vi.fn().mockResolvedValue(value),
  then: (resolve, reject) => Promise.resolve(value).then(resolve, reject),
});

const makeSession = () => ({
  withTransaction: vi.fn(async (callback) => {
    const result = await callback();
    state.transactionCommitted = true;
    return result;
  }),
  endSession: vi.fn(),
});

const group = {
  members: [payerId, friendOneId, friendTwoId].map((user) => ({
    user,
    status: "active",
  })),
};

const makeExpenseDocument = () => ({
  _id: expenseId,
  paidBy: payerId,
  group: groupId,
  totalPaise: 1000,
  date: new Date("2026-01-02T03:04:05.000Z"),
  splits: [
    { user: payerId, amountPaise: 500, status: "accepted" },
    { user: friendOneId, amountPaise: 500, status: "pending" },
  ],
  save: vi.fn().mockResolvedValue(undefined),
});

const configureSideEffects = () => {
  mocks.userFindById.mockReturnValue({
    select: vi.fn().mockResolvedValue({ name: "Payer" }),
  });
  mocks.notificationCreate.mockResolvedValue({ _id: "notification-id" });
  mocks.notificationFindOne.mockResolvedValue(null);
  mocks.emitNotificationCreated.mockResolvedValue(undefined);
  mocks.incrementDashboardVersions.mockResolvedValue(undefined);
  mocks.incrementGroupBalanceVersion.mockResolvedValue(1);
  mocks.logGroupBalanceInvalidation.mockImplementation(() => {});
  mocks.groupFindOne.mockReturnValue(makeQuery(group));
};

describe("paise-exact expense split wiring", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(mongoose, "startSession").mockResolvedValue(makeSession());
    state.transactionCommitted = false;
    state.expenseDocument = makeExpenseDocument();
    configureSideEffects();
    mocks.friendshipFindOne.mockReturnValue(makeQuery({ _id: "friendship" }));
    mocks.expenseCreate.mockResolvedValue([{ _id: expenseId }]);
    mocks.expenseFindById.mockReturnValue(makeQuery(state.expenseDocument));
    mocks.expenseFindOne.mockImplementation(() =>
      makeQuery(state.expenseDocument),
    );
    mocks.expenseFindOneAndUpdate.mockImplementation(async (filter, update) => {
      if (update.$inc?.revisionCount) {
        state.expenseDocument.revisionCount =
          (state.expenseDocument.revisionCount || 0) + update.$inc.revisionCount;
      }
      return state.expenseDocument;
    });
    mocks.expenseUpdateOne.mockResolvedValue({ modifiedCount: 1 });
    mocks.revisionCreate.mockResolvedValue([]);
    mocks.settlementExists.mockReturnValue(makeQuery(null));
  });

  it("uses the engine for personal splits and gives the payer the first-order remainder", async () => {
    const splits = await buildSplits({
      paidBy: payerId,
      totalPaise: 10000,
      splits: [
        { user: payerId, amount: 33.34 },
        { user: friendOneId, amount: 33.33 },
        { user: friendTwoId, amount: 33.33 },
      ],
    });

    expect(splits.map(({ user, amountPaise }) => [user, amountPaise])).toEqual([
      [payerId, 3334],
      [friendOneId, 3333],
      [friendTwoId, 3333],
    ]);
    expect(splits.reduce((total, split) => total + split.amountPaise, 0)).toBe(
      10000,
    );
  });

  it("rejects personal exact splits that do not sum to the total", async () => {
    await expect(
      buildSplits({
        paidBy: payerId,
        totalPaise: 10000,
        splits: [
          { user: payerId, amount: 33.34 },
          { user: friendOneId, amount: 33.33 },
          { user: friendTwoId, amount: 33.32 },
        ],
      }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("keeps the legacy implicit-payer request exact", async () => {
    const splits = await buildSplits({
      paidBy: payerId,
      totalPaise: 10000,
      splits: [
        { user: friendOneId, amount: 33.33 },
        { user: friendTwoId, amount: 33.33 },
      ],
    });

    expect(splits[0]).toMatchObject({ user: payerId, amountPaise: 3334 });
    expect(splits.reduce((total, split) => total + split.amountPaise, 0)).toBe(
      10000,
    );
  });

  it("rejects personal split amounts with more than two decimals", async () => {
    await expect(
      buildSplits({
        paidBy: payerId,
        totalPaise: 10000,
        splits: [{ user: friendOneId, amount: 10.001 }],
      }),
    ).rejects.toBeInstanceOf(ApiError);
  });

  it("preserves rupee precision checks in both creation validators", () => {
    expect(
      validateAddExpenseInput({
        totalAmount: "10.001",
        splits: [],
      }).error,
    ).toBeTruthy();
    expect(
      validateCreateGroupExpense({
        totalAmount: "10",
        description: "Dinner",
        splits: [{ user: friendOneId, amount: "5.001" }],
      }).error,
    ).toBeTruthy();
  });

  it("rejects a one-paise mismatch when creating a group expense", async () => {
    await expect(
      createGroupExpense(payerId, groupId, {
        totalAmount: 10,
        splits: [
          { user: friendOneId, amount: 5 },
          { user: friendTwoId, amount: 4.99 },
        ],
      }),
    ).rejects.toMatchObject({ status: 400 });
    expect(mocks.expenseCreate).not.toHaveBeenCalled();
  });

  it("accepts an exact group split and persists the rupee values", async () => {
    await createGroupExpense(payerId, groupId, {
      totalAmount: 10,
      splits: [
        { user: payerId, amount: 4.99 },
        { user: friendOneId, amount: 5.01 },
      ],
    });

    const [{ totalPaise, splits }] = mocks.expenseCreate.mock.calls[0][0];
    expect(totalPaise).toBe(1000);
    expect(splits.map(({ user, amountPaise }) => [user, amountPaise])).toEqual([
      [payerId, 499],
      [friendOneId, 501],
    ]);
    expect(mocks.revisionCreate).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          action: "created",
          revisionNumber: 1,
          actor: payerId,
        }),
      ],
      { session: expect.any(Object) },
    );
  });

  it("rejects group split amounts with more than two decimals", async () => {
    await expect(
      createGroupExpense(payerId, groupId, {
        totalAmount: 10,
        splits: [
          { user: friendOneId, amount: 5 },
          { user: friendTwoId, amount: 5.001 },
        ],
      }),
    ).rejects.toBeInstanceOf(ApiError);
    expect(mocks.expenseCreate).not.toHaveBeenCalled();
  });

  it("rejects a one-paise mismatch when editing a group expense", async () => {
    await expect(
      updateExpense({
        userId: payerId,
        expenseId,
        totalAmount: 10,
        splits: [
          { user: payerId, amount: 4.99 },
          { user: friendOneId, amount: 5 },
        ],
      }),
    ).rejects.toMatchObject({ status: 400 });
    expect(state.expenseDocument.save).not.toHaveBeenCalled();
  });

  it("accepts exact group edits and rejects sub-cent group edit amounts", async () => {
    await updateExpense({
      userId: payerId,
      expenseId,
      totalAmount: 10,
      splits: [
        { user: payerId, amount: 5 },
        { user: friendOneId, amount: 5 },
      ],
    });
    expect(state.expenseDocument.splits.map((split) => split.amountPaise)).toEqual([
      500,
      500,
    ]);

    state.expenseDocument = makeExpenseDocument();
    mocks.expenseFindById.mockReturnValue(makeQuery(state.expenseDocument));

    await expect(
      updateExpense({
        userId: payerId,
        expenseId,
        totalAmount: 10,
        splits: [
          { user: payerId, amount: 5.005 },
          { user: friendOneId, amount: 4.995 },
        ],
      }),
    ).rejects.toBeInstanceOf(ApiError);
  });
});
