import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";
import Expense from "../../models/Expense.model.js";
import Friendship from "../../models/Friendship.model.js";
import Notification from "../../models/Notification.model.js";
import Settlement from "../../models/Settlement.model.js";
import User from "../../models/User.model.js";
import {
  clearDatabase,
  startInMemoryMongo,
  stopInMemoryMongo,
} from "../../test/integration/mongo.js";
import { rupeesToPaise } from "../expenses/expenseMoney.js";
import {
  calculateFriendBalance,
} from "../../utils/balanceUtils.js";
import {
  approveSettlement,
  declineSettlement,
  initiateSettlement,
} from "./settlement.service.js";
import { fetchExpenseDetails } from "../expenses/expense.service.js";

const mocks = vi.hoisted(() => ({
  emitNotificationCreated: vi.fn(),
}));

vi.mock("../notifications/notification.delivery.js", () => ({
  emitNotificationCreated: mocks.emitNotificationCreated,
}));

let userSequence = 0;

const createFriends = async () => {
  userSequence += 1;
  const debtor = await User.create({
    name: `Debtor ${userSequence}`,
    username: `debtor${userSequence}`,
    email: `debtor${userSequence}@example.test`,
  });
  const creditor = await User.create({
    name: `Creditor ${userSequence}`,
    username: `creditor${userSequence}`,
    email: `creditor${userSequence}@example.test`,
  });
  await Friendship.create({ user1: debtor._id, user2: creditor._id });
  return { debtor, creditor };
};

const createDebt = async (debtor, creditor, amountPaise, index = 0) =>
  Expense.create({
    paidBy: creditor._id,
    totalPaise: amountPaise + 1000,
    currency: "INR",
    splits: [
      {
        user: creditor._id,
        amountPaise: 1000,
        status: "accepted",
      },
      {
        user: debtor._id,
        amountPaise,
        status: "accepted",
      },
    ],
    description: `Debt ${index}`,
    category: "food",
    date: new Date(Date.UTC(2026, 0, index + 1)),
    revisionCount: 1,
  });

const requestPartial = (debtor, creditor, amountPaise, options = {}) =>
  initiateSettlement({
    from: debtor._id,
    friendId: creditor._id,
    amount: amountPaise / 100,
    ...options,
  });

const readOutstandingPaise = async (debtor, creditor) => {
  const expenses = await Expense.find({
    paidBy: creditor._id,
    "splits.user": debtor._id,
    deletedAt: null,
  });
  const acceptedSettlements = await Settlement.find({
    from: debtor._id,
    to: creditor._id,
    status: "accepted",
  });
  const { youOwe } = calculateFriendBalance(
    debtor._id.toString(),
    creditor._id.toString(),
    expenses,
    acceptedSettlements,
  );
  return rupeesToPaise(String(youOwe));
};

beforeAll(async () => {
  await startInMemoryMongo();
});

afterAll(async () => {
  await stopInMemoryMongo();
});

beforeEach(async () => {
  await clearDatabase();
  userSequence = 0;
  vi.clearAllMocks();
  mocks.emitNotificationCreated.mockResolvedValue(undefined);
});

describe("partial friend settlements", () => {
  it("reports a partial allocation as partially settled in expense details", async () => {
    const { debtor, creditor } = await createFriends();
    const expense = await createDebt(debtor, creditor, 1000);
    const settlement = await requestPartial(debtor, creditor, 375);
    await approveSettlement({
      userId: creditor._id,
      settlementId: settlement._id,
    });

    const details = await fetchExpenseDetails({
      userId: creditor._id,
      expenseId: expense._id,
    });

    expect(details.status).toBe("partially_settled");
    expect(details.settledFriends).toBe(0);
    expect(
      details.participants.find(
        (participant) => participant.userId === debtor._id.toString(),
      ).settlementStatus,
    ).toBe("partially_settled");
  });

  it("accepts partial requests and settles the remaining balance exactly", async () => {
    const { debtor, creditor } = await createFriends();
    await createDebt(debtor, creditor, 1000);

    const first = await requestPartial(debtor, creditor, 375);
    await approveSettlement({
      userId: creditor._id,
      settlementId: first._id,
    });
    expect(await readOutstandingPaise(debtor, creditor)).toBe(625);

    const second = await requestPartial(debtor, creditor, 625);
    await approveSettlement({
      userId: creditor._id,
      settlementId: second._id,
    });
    expect(await readOutstandingPaise(debtor, creditor)).toBe(0);
  });

  it("rejects amounts exceeding outstanding less same-direction pending reservations", async () => {
    const { debtor, creditor } = await createFriends();
    await createDebt(debtor, creditor, 1000);
    await requestPartial(debtor, creditor, 700);

    await expect(requestPartial(debtor, creditor, 301)).rejects.toMatchObject({
      status: 400,
    });
    await expect(requestPartial(debtor, creditor, 1001)).rejects.toMatchObject({
      status: 400,
    });
  });

  it("releases a pending reservation when the creditor rejects it", async () => {
    const { debtor, creditor } = await createFriends();
    await createDebt(debtor, creditor, 1000);
    const pending = await requestPartial(debtor, creditor, 700);

    await declineSettlement({
      userId: creditor._id,
      settlementId: pending._id,
      reason: "Not now",
    });

    const replacement = await requestPartial(debtor, creditor, 1000);
    expect(replacement.amountPaise).toBe(1000);
  });

  it("preserves split, outstanding, and reservation bounds for random request sequences", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.record({
          debts: fc.array(fc.integer({ min: 1, max: 2000 }), {
            minLength: 1,
            maxLength: 4,
          }),
          actions: fc.array(
            fc.record({
              type: fc.constantFrom("request", "accept", "reject"),
              amountPaise: fc.integer({ min: 1, max: 9000 }),
            }),
            { minLength: 1, maxLength: 8 },
          ),
        }),
        async ({ debts, actions }) => {
          const { debtor, creditor } = await createFriends();
          for (let index = 0; index < debts.length; index += 1) {
            await createDebt(debtor, creditor, debts[index], index);
          }

          const initialReservation = await requestPartial(
            debtor,
            creditor,
            1,
          );
          await approveSettlement({
            userId: creditor._id,
            settlementId: initialReservation._id,
          });

          const pendingIds = [];
          for (const action of actions) {
            if (action.type === "request") {
              try {
                const settlement = await requestPartial(
                  debtor,
                  creditor,
                  action.amountPaise,
                );
                pendingIds.push(settlement._id);
              } catch (error) {
                expect(error.status).toBe(400);
              }
            } else if (pendingIds.length > 0) {
              const settlementId = pendingIds.shift();
              if (action.type === "accept") {
                await approveSettlement({
                  userId: creditor._id,
                  settlementId,
                });
              } else {
                await declineSettlement({
                  userId: creditor._id,
                  settlementId,
                });
              }
            }

            const outstandingPaise = await readOutstandingPaise(
              debtor,
              creditor,
            );
            const pendingSettlements = await Settlement.find({
              from: debtor._id,
              to: creditor._id,
              status: "pending",
            });
            const reservedPaise = pendingSettlements.reduce(
              (sum, settlement) => sum + settlement.amountPaise,
              0,
            );
            const expenses = await Expense.find({
              paidBy: creditor._id,
              "splits.user": debtor._id,
              deletedAt: null,
            });
            const acceptedSettlements = await Settlement.find({
              from: debtor._id,
              to: creditor._id,
              status: "accepted",
            });
            const acceptedByExpense = new Map();
            acceptedSettlements.forEach((settlement) => {
              settlement.allocations.forEach((allocation) => {
                const expenseId = allocation.expense.toString();
                acceptedByExpense.set(
                  expenseId,
                  (acceptedByExpense.get(expenseId) || 0)
                    + allocation.amountPaise,
                );
              });
            });

            expect(outstandingPaise).toBeGreaterThanOrEqual(0);
            expect(reservedPaise).toBeLessThanOrEqual(outstandingPaise);
            expenses.forEach((expense) => {
              const debtorSplit = expense.splits.find((split) =>
                split.user.equals(debtor._id),
              );
              expect(
                acceptedByExpense.get(expense._id.toString()) || 0,
              ).toBeLessThanOrEqual(debtorSplit.amountPaise);
            });
          }
        },
      ),
      { seed: 20261205, numRuns: 20 },
    );
  }, 60000);

  it("serializes concurrent partial requests so reservations cannot exceed outstanding", async () => {
    const { debtor, creditor } = await createFriends();
    await createDebt(debtor, creditor, 1000);

    const results = await Promise.allSettled([
      requestPartial(debtor, creditor, 600),
      requestPartial(debtor, creditor, 600),
    ]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const outstandingPaise = await readOutstandingPaise(debtor, creditor);
    const pendingSettlements = await Settlement.find({
      from: debtor._id,
      to: creditor._id,
      status: "pending",
    });
    expect(
      pendingSettlements.reduce(
        (sum, settlement) => sum + settlement.amountPaise,
        0,
      ),
    ).toBeLessThanOrEqual(outstandingPaise);
  });

  it("accepts a settlement exactly once under concurrent approval", async () => {
    const { debtor, creditor } = await createFriends();
    const [expense] = await Promise.all([
      createDebt(debtor, creditor, 1000),
    ]);
    const settlement = await requestPartial(debtor, creditor, 1000);

    const results = await Promise.allSettled([
      approveSettlement({
        userId: creditor._id,
        settlementId: settlement._id,
      }),
      approveSettlement({
        userId: creditor._id,
        settlementId: settlement._id,
      }),
    ]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
    expect((await Settlement.findById(settlement._id)).status).toBe("accepted");
    expect((await Expense.findById(expense._id)).settlementLockVersion).toBe(1);
  });

  it("replays idempotent requests without a second notification and rejects changed payloads", async () => {
    const { debtor, creditor } = await createFriends();
    await createDebt(debtor, creditor, 1000);
    const request = {
      clientRequestId: "settlement-once",
      method: "upi",
      reference: "transaction-123",
    };

    const original = await requestPartial(debtor, creditor, 400, request);
    const replay = await requestPartial(debtor, creditor, 400, request);
    expect(replay._id).toEqual(original._id);
    expect(replay).toMatchObject({
      amountPaise: 400,
      method: "upi",
      reference: "transaction-123",
    });
    expect(await Notification.countDocuments({ type: "settlement_request" })).toBe(1);
    expect(mocks.emitNotificationCreated).toHaveBeenCalledTimes(1);

    await expect(
      requestPartial(debtor, creditor, 401, request),
    ).rejects.toMatchObject({ status: 409 });
  });

  it("re-checks allocation fit before accepting a pending settlement", async () => {
    const { debtor, creditor } = await createFriends();
    const [expense] = await Promise.all([
      createDebt(debtor, creditor, 1000),
    ]);
    const settlement = await Settlement.create({
      from: debtor._id,
      to: creditor._id,
      amountPaise: 1001,
      status: "pending",
      expenses: [expense._id],
      allocations: [{ expense: expense._id, amountPaise: 1001 }],
    });

    await expect(
      approveSettlement({
        userId: creditor._id,
        settlementId: settlement._id,
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect((await Settlement.findById(settlement._id)).status).toBe("pending");
  });
});
