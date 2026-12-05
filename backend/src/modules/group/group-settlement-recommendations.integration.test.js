import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import Expense from "../../models/Expense.model.js";
import ExpenseRevision from "../../models/ExpenseRevision.model.js";
import Group from "../../models/Group.model.js";
import User from "../../models/User.model.js";
import {
  clearDatabase,
  startInMemoryMongo,
  stopInMemoryMongo,
} from "../../test/integration/mongo.js";
import {
  calculateGroupBalances,
  settleUpGroup,
} from "./group.service.js";
import { approveSettlement } from "../settlements/settlement.service.js";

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

const createUser = async (label) => {
  userSequence += 1;
  return User.create({
    name: label,
    username: `member${userSequence}`,
    email: `member${userSequence}@example.test`,
  });
};

const createExpense = async ({ group, paidBy, debtor, description, date }) => {
  const splits = [
    { user: paidBy._id, amountPaise: 0, status: "accepted" },
    { user: debtor._id, amountPaise: 1000, status: "accepted" },
  ];
  const expense = await Expense.create({
    paidBy: paidBy._id,
    totalPaise: 1000,
    currency: "INR",
    splits,
    description,
    category: "other",
    group: group._id,
    date,
    revisionCount: 1,
  });

  await ExpenseRevision.create({
    expenseId: expense._id,
    revisionNumber: 1,
    action: "created",
    actor: paidBy._id,
    before: null,
    after: {
      totalPaise: 1000,
      currency: "INR",
      category: "other",
      description,
      date,
      paidBy: paidBy._id,
      group: group._id,
      splits,
    },
  });

  return expense;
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

describe("group settle-up recommendations", () => {
  it("settles an indirect recommended transfer across three members", async () => {
    const [alice, bob, cara] = await Promise.all([
      createUser("Alice"),
      createUser("Bob"),
      createUser("Cara"),
    ]);
    const group = await Group.create({
      name: "Indirect settlement",
      createdBy: alice._id,
      members: [alice, bob, cara].map((user) => ({
        user: user._id,
        status: "active",
      })),
    });

    await createExpense({
      group,
      paidBy: alice,
      debtor: bob,
      description: "Alice paid for Bob",
      date: new Date("2026-01-01T00:00:00.000Z"),
    });
    await createExpense({
      group,
      paidBy: bob,
      debtor: cara,
      description: "Bob paid for Cara",
      date: new Date("2026-01-02T00:00:00.000Z"),
    });

    const before = await calculateGroupBalances(cara._id, group._id);
    expect(before.settlements).toHaveLength(1);
    const recommendation = before.settlements[0];
    expect(recommendation.from._id.toString()).toBe(cara._id.toString());
    expect(recommendation.to._id.toString()).toBe(alice._id.toString());

    const settlement = await settleUpGroup(cara._id, group._id, {
      toUserId: alice._id,
      amount: recommendation.amount,
    });
    await approveSettlement({
      userId: alice._id,
      settlementId: settlement._id,
    });

    const after = await calculateGroupBalances(cara._id, group._id);
    expect(after.memberBalances.map(({ balance }) => balance)).toEqual([
      0,
      0,
      0,
    ]);
  });
});
