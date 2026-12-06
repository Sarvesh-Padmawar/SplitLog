import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";
import Expense from "../../models/Expense.model.js";
import ExpenseRevision from "../../models/ExpenseRevision.model.js";
import Group from "../../models/Group.model.js";
import User from "../../models/User.model.js";
import { rupeesToPaise } from "../expenses/expenseMoney.js";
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

const createExpense = async ({
  group,
  paidBy,
  debtor,
  description,
  date,
  amountPaise = 1000,
}) => {
  const splits = [
    { user: paidBy._id, amountPaise: 0, status: "accepted" },
    { user: debtor._id, amountPaise, status: "accepted" },
  ];
  const expense = await Expense.create({
    paidBy: paidBy._id,
    totalPaise: amountPaise,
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

const expectZeroSum = (balances) => {
  const balancesPaise = balances.memberBalances.map(({ balance }) =>
    balance < 0
      ? -rupeesToPaise(String(-balance))
      : rupeesToPaise(String(balance)),
  );
  expect(balancesPaise.reduce((sum, balance) => sum + balance, 0)).toBe(0);
  return balancesPaise;
};

const settleRecommendations = async (group, recommendations) => {
  for (const recommendation of recommendations) {
    const settlement = await settleUpGroup(recommendation.from._id, group._id, {
      toUserId: recommendation.to._id,
      amount: recommendation.amount,
    });
    await approveSettlement({
      userId: recommendation.to._id,
      settlementId: settlement._id,
    });
    expectZeroSum(
      await calculateGroupBalances(recommendation.from._id, group._id),
    );
  }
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
    expect(before.settlements).toHaveLength(2);
    expect(before.settlements.map(({ from, to }) => [
      from._id.toString(),
      to._id.toString(),
    ])).toEqual(expect.arrayContaining([
      [bob._id.toString(), alice._id.toString()],
      [cara._id.toString(), bob._id.toString()],
    ]));

    await settleRecommendations(group, before.settlements);

    const after = await calculateGroupBalances(cara._id, group._id);
    expect(after.memberBalances.map(({ balance }) => balance)).toEqual([
      0,
      0,
      0,
    ]);
  });

  it("nets debts in both directions and settles only the net amount", async () => {
    const [alice, bob] = await Promise.all([
      createUser("Alice"),
      createUser("Bob"),
    ]);
    const group = await Group.create({
      name: "Opposing direct debts",
      createdBy: alice._id,
      members: [alice, bob].map((user) => ({
        user: user._id,
        status: "active",
      })),
    });

    await createExpense({
      group,
      paidBy: alice,
      debtor: bob,
      description: "Alice paid for Bob",
      date: new Date("2026-02-01T00:00:00.000Z"),
      amountPaise: 1000,
    });
    await createExpense({
      group,
      paidBy: bob,
      debtor: alice,
      description: "Bob paid for Alice",
      date: new Date("2026-02-02T00:00:00.000Z"),
      amountPaise: 600,
    });

    const before = await calculateGroupBalances(alice._id, group._id);
    expect(before.settlements).toHaveLength(1);
    expect(before.settlements[0].from._id.toString()).toBe(bob._id.toString());
    expect(before.settlements[0].to._id.toString()).toBe(alice._id.toString());
    expect(rupeesToPaise(String(before.settlements[0].amount))).toBe(400);

    const partialSettlement = await settleUpGroup(bob._id, group._id, {
      toUserId: alice._id,
      amount: before.settlements[0].amount / 2,
    });
    await approveSettlement({
      userId: alice._id,
      settlementId: partialSettlement._id,
    });

    const afterPartial = await calculateGroupBalances(alice._id, group._id);
    expect(expectZeroSum(afterPartial)).toEqual([200, -200]);
    expect(afterPartial.settlements).toHaveLength(1);

    const remainingSettlement = await settleUpGroup(bob._id, group._id, {
      toUserId: alice._id,
      amount: afterPartial.settlements[0].amount,
    });
    await approveSettlement({
      userId: alice._id,
      settlementId: remainingSettlement._id,
    });

    const after = await calculateGroupBalances(alice._id, group._id);
    expect(expectZeroSum(after)).toEqual([0, 0]);
  });

  it("preserves executable single-direction recommendations", async () => {
    const [alice, bob] = await Promise.all([
      createUser("Alice"),
      createUser("Bob"),
    ]);
    const group = await Group.create({
      name: "Single direct debt",
      createdBy: alice._id,
      members: [alice, bob].map((user) => ({
        user: user._id,
        status: "active",
      })),
    });

    await createExpense({
      group,
      paidBy: alice,
      debtor: bob,
      description: "Alice paid for Bob",
      date: new Date("2026-03-01T00:00:00.000Z"),
    });

    const balances = await calculateGroupBalances(bob._id, group._id);
    expect(balances.settlements).toHaveLength(1);
    expect(balances.settlements[0]).toMatchObject({
      from: { _id: bob._id },
      to: { _id: alice._id },
      amount: 10,
    });
  });

  it("settles random direct debts for up to six members, including a removed debtor", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 3, max: 6 }),
        fc.array(
          fc.record({
            payerIndex: fc.integer({ min: 0, max: 4 }),
            debtorIndex: fc.integer({ min: 0, max: 4 }),
            amountPaise: fc.integer({ min: 1, max: 10_000 }),
          }),
          { maxLength: 8 },
        ),
        async (memberCount, randomDebts) => {
          const members = await Promise.all(
            Array.from({ length: memberCount }, (_, index) =>
              createUser(`Member ${index}`),
            ),
          );
          const group = await Group.create({
            name: "Random direct debts",
            createdBy: members[0]._id,
            members: members.map((user, index) => ({
              user: user._id,
              status: index === memberCount - 1 ? "removed" : "active",
            })),
          });

          await createExpense({
            group,
            paidBy: members[0],
            debtor: members[memberCount - 1],
            description: "Removed member remains a debtor",
            date: new Date("2026-04-01T00:00:00.000Z"),
            amountPaise: 100,
          });

          let day = 2;
          for (const debt of randomDebts) {
            if (
              debt.payerIndex >= memberCount - 1
              || debt.debtorIndex >= memberCount - 1
              || debt.payerIndex === debt.debtorIndex
            ) {
              continue;
            }

            await createExpense({
              group,
              paidBy: members[debt.payerIndex],
              debtor: members[debt.debtorIndex],
              description: `Random debt ${day}`,
              date: new Date(`2026-04-${String(day).padStart(2, "0")}T00:00:00.000Z`),
              amountPaise: debt.amountPaise,
            });
            day += 1;
          }

          const before = await calculateGroupBalances(members[0]._id, group._id);
          const beforePaise = expectZeroSum(before);
          expect(beforePaise[memberCount - 1]).not.toBe(0);

          await settleRecommendations(group, before.settlements);

          const after = await calculateGroupBalances(members[0]._id, group._id);
          expect(expectZeroSum(after)).toEqual(members.map(() => 0));
        },
      ),
      { seed: 20261205, numRuns: 20 },
    );
  }, 120_000);
});
