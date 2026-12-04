import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import Expense from "../../models/Expense.model.js";
import ExpenseRevision from "../../models/ExpenseRevision.model.js";
import Friendship from "../../models/Friendship.model.js";
import Group from "../../models/Group.model.js";
import Notification from "../../models/Notification.model.js";
import Settlement from "../../models/Settlement.model.js";
import User from "../../models/User.model.js";
import {
  clearDatabase,
  startInMemoryMongo,
  stopInMemoryMongo,
} from "../../test/integration/mongo.js";
import {
  createExpense,
  removeExpense,
  updateExpense,
} from "../expenses/expense.service.js";
import {
  calculateGroupBalances,
  getGroupExpenses,
} from "../group/group.service.js";
import {
  fetchDashboardSummary,
  fetchFriendBalances,
  fetchRecentTransactions,
} from "../dashboard/dashboard.service.js";
import { fetchExpenseHistoryWithFriend } from "../history/history.service.js";
import { approveSettlement } from "../settlements/settlement.service.js";
import { signedRupeesToPaise } from "../../utils/balanceUtils.js";

const mocks = vi.hoisted(() => ({
  sendToUser: vi.fn(),
  sendToRoom: vi.fn(),
  emitNotificationCreated: vi.fn(),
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

let userSequence = 0;

const createUser = async (label = "member") => {
  userSequence += 1;
  return User.create({
    name: `${label} ${userSequence}`,
    username: `testuser${userSequence}`,
    email: `testuser${userSequence}@example.test`,
  });
};

const createFriends = async () => {
  const payer = await createUser("Payer");
  const friend = await createUser("Friend");
  await Friendship.create({ user1: payer._id, user2: friend._id });
  return { payer, friend };
};

const createExpenseRequest = (payer, friend, overrides = {}) => ({
  paidBy: payer._id,
  totalAmount: 10.07,
  splits: [{ user: friend._id, amount: 3.03 }],
  description: "Test lunch",
  location: "Office",
  category: "food",
  date: new Date("2026-11-15T12:00:00.000Z"),
  ...overrides,
});

const seedExpense = async ({
  payer,
  friend,
  totalPaise = 1003,
  friendPaise = 402,
  group = null,
  description = "Ledger expense",
  date = new Date(),
}) =>
  Expense.create({
    paidBy: payer._id,
    totalPaise,
    currency: "INR",
    splits: [
      {
        user: payer._id,
        amountPaise: totalPaise - friendPaise,
        status: "accepted",
      },
      {
        user: friend._id,
        amountPaise: friendPaise,
        status: "accepted",
      },
    ],
    description,
    category: "food",
    group: group?._id ?? null,
    date,
    revisionCount: 1,
  });

const paiseKeys = (value) => {
  if (!value || typeof value !== "object" || value._bsontype) return [];
  return Object.entries(value).flatMap(([key, child]) => [
    ...(key.toLowerCase().includes("paise") ? [key] : []),
    ...paiseKeys(child),
  ]);
};

beforeAll(async () => {
  await startInMemoryMongo();
});

afterAll(async () => {
  await stopInMemoryMongo();
});

beforeEach(async () => {
  await clearDatabase();
  vi.clearAllMocks();
  userSequence = 0;
  mocks.emitNotificationCreated.mockResolvedValue(undefined);
});

describe("real expense creation and idempotency", () => {
  it("persists paise, revision and notification, then delivers only after commit", async () => {
    const { payer, friend } = await createFriends();
    mocks.emitNotificationCreated.mockImplementation(async () => {
      expect(await Expense.countDocuments()).toBe(1);
      expect(await ExpenseRevision.countDocuments()).toBe(1);
      expect(await Notification.countDocuments()).toBe(1);
    });

    const expense = await createExpense(
      createExpenseRequest(payer, friend, { clientRequestId: "create-once" }),
    );

    expect(expense.totalPaise).toBe(1007);
    expect(expense.splits.map((split) => split.amountPaise)).toEqual([704, 303]);
    expect(expense.revisionCount).toBe(1);
    const revision = await ExpenseRevision.findOne({ expenseId: expense._id });
    expect(revision).toMatchObject({
      revisionNumber: 1,
      action: "created",
      before: null,
      after: { totalPaise: 1007 },
    });
    expect(await Notification.countDocuments({
      expense: expense._id,
      recipient: friend._id,
      type: "split_request_pending",
    })).toBe(1);
    expect(mocks.emitNotificationCreated).toHaveBeenCalledTimes(1);
    expect(mocks.sendToUser).toHaveBeenCalledTimes(2);
  });

  it("replays the same request without creating another expense, revision or notification", async () => {
    const { payer, friend } = await createFriends();
    const request = createExpenseRequest(payer, friend, {
      clientRequestId: "stable-key",
    });

    const first = await createExpense(request);
    const replay = await createExpense(request);

    expect(replay._id).toEqual(first._id);
    expect(await Expense.countDocuments()).toBe(1);
    expect(await ExpenseRevision.countDocuments()).toBe(1);
    expect(await Notification.countDocuments()).toBe(1);
    expect(mocks.emitNotificationCreated).toHaveBeenCalledTimes(1);
    expect(mocks.sendToUser).toHaveBeenCalledTimes(2);
  });

  it("returns 409 when an idempotency key is reused with a different payload", async () => {
    const { payer, friend } = await createFriends();
    const request = createExpenseRequest(payer, friend, {
      clientRequestId: "reused-key",
    });
    await createExpense(request);

    await expect(
      createExpense({ ...request, description: "Different lunch" }),
    ).rejects.toMatchObject({ status: 409 });
    expect(await Expense.countDocuments()).toBe(1);
    expect(await ExpenseRevision.countDocuments()).toBe(1);
    expect(await Notification.countDocuments()).toBe(1);
  });

  it("allows concurrent retries with one idempotency key to create exactly one expense", async () => {
    const { payer, friend } = await createFriends();
    const request = createExpenseRequest(payer, friend, {
      clientRequestId: "concurrent-key",
    });

    const results = await Promise.all([
      createExpense(request),
      createExpense(request),
    ]);

    expect(results[0]._id).toEqual(results[1]._id);
    expect(await Expense.countDocuments()).toBe(1);
    expect(await ExpenseRevision.countDocuments()).toBe(1);
    expect(await Notification.countDocuments()).toBe(1);
    expect(mocks.emitNotificationCreated).toHaveBeenCalledTimes(1);
  });
});

describe("real expense revisions and rollback", () => {
  it("writes contiguous before/after revisions and retains a deleted expense tombstone", async () => {
    const { payer, friend } = await createFriends();
    const expense = await createExpense(createExpenseRequest(payer, friend));

    await updateExpense({
      userId: payer._id,
      expenseId: expense._id,
      totalAmount: 12.07,
      splits: [{ user: friend._id, amount: 4.03 }],
      description: "Lunch updated",
      location: "Office",
      category: "food",
      date: expense.date,
    });
    await updateExpense({
      userId: payer._id,
      expenseId: expense._id,
      totalAmount: 15.07,
      splits: [{ user: friend._id, amount: 5.03 }],
      description: "Lunch updated twice",
      location: "Office",
      category: "food",
      date: expense.date,
    });
    await removeExpense({
      userId: payer._id,
      expenseId: expense._id,
      deleteReason: "No longer needed",
    });

    const revisions = await ExpenseRevision.find({ expenseId: expense._id })
      .sort({ revisionNumber: 1 });
    expect(revisions.map((revision) => revision.revisionNumber)).toEqual([
      1, 2, 3, 4,
    ]);
    expect(revisions.map((revision) => revision.action)).toEqual([
      "created",
      "edited",
      "edited",
      "deleted",
    ]);
    expect(revisions[1].before.description).toBe("Test lunch");
    expect(revisions[1].after.description).toBe("Lunch updated");
    expect(revisions[2].before.description).toBe("Lunch updated");
    expect(revisions[2].after.description).toBe("Lunch updated twice");
    expect(revisions[3].before.description).toBe("Lunch updated twice");
    expect(revisions[3].after).toBeNull();
    expect(revisions[3].reason).toBe("No longer needed");

    const tombstone = await Expense.findById(expense._id);
    expect(tombstone.deletedAt).toBeInstanceOf(Date);
    expect(tombstone.revisionCount).toBe(4);
    expect(await Expense.countDocuments({ _id: expense._id })).toBe(1);
  });

  it("keeps revision numbers unique and contiguous for concurrent edits", async () => {
    const { payer, friend } = await createFriends();
    const expense = await createExpense(createExpenseRequest(payer, friend));
    const edit = (suffix, totalAmount) =>
      updateExpense({
        userId: payer._id,
        expenseId: expense._id,
        totalAmount,
        splits: [{ user: friend._id, amount: totalAmount / 3 }],
        description: `Concurrent edit ${suffix}`,
        location: "Office",
        category: "food",
        date: expense.date,
      });

    const results = await Promise.allSettled([
      edit("A", 18),
      edit("B", 21),
    ]);
    const rejected = results.filter((result) => result.status === "rejected");
    expect(rejected.every((result) => result.reason.status === 409)).toBe(true);

    const revisions = await ExpenseRevision.find({ expenseId: expense._id })
      .sort({ revisionNumber: 1 });
    expect(revisions.map((revision) => revision.revisionNumber)).toEqual(
      Array.from({ length: revisions.length }, (_, index) => index + 1),
    );
    expect(revisions.length).toBe(1 + results.filter(
      (result) => result.status === "fulfilled",
    ).length);
    expect(new Set(revisions.map((revision) => revision.revisionNumber)).size)
      .toBe(revisions.length);
  });

  it("rolls back the expense when revision insertion fails inside the transaction", async () => {
    const { payer, friend } = await createFriends();
    const revisionCreate = vi.spyOn(ExpenseRevision, "create")
      .mockRejectedValueOnce(new Error("forced revision insert failure"));

    try {
      await expect(
        createExpense(createExpenseRequest(payer, friend)),
      ).rejects.toThrow("forced revision insert failure");
    } finally {
      revisionCreate.mockRestore();
    }

    expect(await Expense.countDocuments()).toBe(0);
    expect(await ExpenseRevision.countDocuments()).toBe(0);
    expect(await Notification.countDocuments()).toBe(0);
    expect(mocks.emitNotificationCreated).not.toHaveBeenCalled();
    expect(mocks.sendToUser).not.toHaveBeenCalled();
    expect(mocks.sendToRoom).not.toHaveBeenCalled();
  });
});

describe("real tombstone reads and money serialization", () => {
  it("excludes deleted expenses from friend balances, dashboard, group balances and history", async () => {
    const { payer, friend } = await createFriends();
    const group = await Group.create({
      name: "Ledger group",
      createdBy: payer._id,
      members: [
        { user: payer._id, status: "active" },
        { user: friend._id, status: "active" },
      ],
    });
    const now = new Date();
    const activeExpense = await seedExpense({ payer, friend, group, date: now });
    const deletedExpense = await seedExpense({
      payer,
      friend,
      group,
      date: new Date(now.getTime() - 1000),
      description: "Deleted ledger expense",
    });

    await removeExpense({ userId: payer._id, expenseId: deletedExpense._id });

    const friendBalances = await fetchFriendBalances({ userId: payer._id });
    expect(friendBalances).toHaveLength(1);
    expect(friendBalances[0].balance).toBe(4.02);

    const recentTransactions = await fetchRecentTransactions({
      userId: payer._id,
    });
    expect(recentTransactions).toHaveLength(1);
    expect(recentTransactions[0].id).toEqual(activeExpense._id);

    const summary = await fetchDashboardSummary({ userId: payer._id });
    expect(summary.youGet).toBe(4.02);
    expect(summary.youPaid).toBe(10.03);

    const groupExpenses = await getGroupExpenses(payer._id, group._id);
    expect(groupExpenses.map((expense) => expense._id)).toEqual([
      activeExpense._id,
    ]);
    const groupBalances = await calculateGroupBalances(payer._id, group._id);
    expect(groupBalances.totalExpenses).toBe(10.03);

    const history = await fetchExpenseHistoryWithFriend({
      userId: payer._id,
      friendId: friend._id,
      queryParams: {},
    });
    expect(history.data).toHaveLength(1);
    expect(history.data[0]._id).toEqual(activeExpense._id);
  });

  it("keeps group balances exactly zero-sum for odd-paise splits and omits Paise keys", async () => {
    const first = await createUser("First");
    const second = await createUser("Second");
    const third = await createUser("Third");
    const group = await Group.create({
      name: "Odd paise group",
      createdBy: first._id,
      members: [first._id, second._id, third._id].map((user) => ({
        user,
        status: "active",
      })),
    });

    await Expense.create([
      {
        paidBy: first._id,
        totalPaise: 10001,
        currency: "INR",
        splits: [
          { user: first._id, amountPaise: 3334, status: "accepted" },
          { user: second._id, amountPaise: 3333, status: "accepted" },
          { user: third._id, amountPaise: 3334, status: "accepted" },
        ],
        group: group._id,
        description: "Odd split one",
      },
      {
        paidBy: second._id,
        totalPaise: 10001,
        currency: "INR",
        splits: [
          { user: first._id, amountPaise: 5001, status: "accepted" },
          { user: second._id, amountPaise: 5000, status: "accepted" },
        ],
        group: group._id,
        description: "Odd split two",
      },
    ]);

    const balances = await calculateGroupBalances(first._id, group._id);
    const totalBalancePaise = balances.memberBalances.reduce(
      (total, member) => total + signedRupeesToPaise(member.balance),
      0,
    );
    expect(totalBalancePaise).toBe(0);

    const apiExpenses = await getGroupExpenses(first._id, group._id);
    expect(paiseKeys(apiExpenses)).toEqual([]);
    expect(paiseKeys(balances)).toEqual([]);
  });
});

describe("real settlement locking and acceptance", () => {
  it.each(["pending", "accepted"])(
    "blocks edits and deletes while a %s settlement is linked",
    async (status) => {
      const { payer, friend } = await createFriends();
      const expense = await seedExpense({ payer, friend });
      await Settlement.create({
        from: friend._id,
        to: payer._id,
        amountPaise: 402,
        status,
        expenses: [expense._id],
        allocations: [{ expense: expense._id, amountPaise: 402 }],
      });

      await expect(
        updateExpense({
          userId: payer._id,
          expenseId: expense._id,
          totalAmount: 12,
          splits: [{ user: friend._id, amount: 4.02 }],
          description: "Attempted edit",
        }),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        removeExpense({ userId: payer._id, expenseId: expense._id }),
      ).rejects.toMatchObject({ status: 409 });

      expect((await Expense.findById(expense._id)).deletedAt).toBeNull();
      expect(await ExpenseRevision.countDocuments({ expenseId: expense._id }))
        .toBe(0);
    },
  );

  it("accepts a settlement exactly once under concurrent requests", async () => {
    const { payer, friend } = await createFriends();
    const expense = await seedExpense({ payer, friend });
    const settlement = await Settlement.create({
      from: friend._id,
      to: payer._id,
      amountPaise: 402,
      status: "pending",
      expenses: [expense._id],
      allocations: [{ expense: expense._id, amountPaise: 402 }],
    });

    const results = await Promise.allSettled([
      approveSettlement({ userId: payer._id, settlementId: settlement._id }),
      approveSettlement({ userId: payer._id, settlementId: settlement._id }),
    ]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
    expect((await Settlement.findById(settlement._id)).status).toBe("accepted");
  });
});
