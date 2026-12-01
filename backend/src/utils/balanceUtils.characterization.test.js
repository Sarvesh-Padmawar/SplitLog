import { describe, expect, it } from "vitest";
import {
  allocateSettlementsFIFO,
  calculateDashboardSummary,
  calculateFriendBalance,
  calculateNetBalances,
  deriveExpenseStatus,
} from "./balanceUtils.js";

const ids = {
  alice: "aaaaaaaaaaaaaaaaaaaaaaaa",
  bob: "bbbbbbbbbbbbbbbbbbbbbbbb",
  cara: "cccccccccccccccccccccccc",
};

const split = (user, amount) => ({ user, amount, status: "accepted" });

const expense = (id, paidBy, splits, date) => ({
  _id: id,
  paidBy,
  splits,
  totalAmount: splits.reduce((total, item) => total + item.amount, 0),
  date: new Date(date),
});

const sharedExpenses = [
  expense(
    "111111111111111111111111",
    ids.alice,
    [
      split(ids.alice, 33.34),
      split(ids.bob, 33.33),
      split(ids.cara, 33.33),
    ],
    "2026-03-01",
  ),
  expense(
    "222222222222222222222222",
    ids.bob,
    [split(ids.bob, 25), split(ids.alice, 25)],
    "2026-03-02",
  ),
];

const sharedSettlements = [
  {
    _id: "aaaaaaaaaaaaaaaaaaaaaaa1",
    from: ids.bob,
    to: ids.alice,
    status: "accepted",
    amount: 5,
    expenses: [sharedExpenses[0]._id],
    allocations: [{ expense: sharedExpenses[0]._id, amount: 5 }],
  },
  {
    _id: "aaaaaaaaaaaaaaaaaaaaaaa2",
    from: ids.alice,
    to: ids.bob,
    status: "accepted",
    amount: 10,
    expenses: [sharedExpenses[1]._id],
    allocations: [{ expense: sharedExpenses[1]._id, amount: 10 }],
  },
];

describe("rupee ledger characterization", () => {
  it("preserves friend balance, FIFO, dashboard, and ledger outputs in both directions", () => {
    const aliceBalance = calculateFriendBalance(
      ids.alice,
      ids.bob,
      sharedExpenses,
      sharedSettlements,
    );
    const bobBalance = calculateFriendBalance(
      ids.bob,
      ids.alice,
      sharedExpenses,
      sharedSettlements,
    );

    expect(aliceBalance).toEqual({
      youOwe: 0,
      theyOwe: 13.33,
      netBalance: 13.33,
    });
    expect(bobBalance).toEqual({
      youOwe: 13.33,
      theyOwe: 0,
      netBalance: -13.33,
    });
    expect(calculateNetBalances(
      ids.alice,
      [
        { user1: { _id: ids.alice }, user2: { _id: ids.bob } },
        { user1: { _id: ids.alice }, user2: { _id: ids.cara } },
      ],
      sharedExpenses,
      sharedSettlements,
    ).map(({ youOwe, theyOwe, netBalance }) => ({
      youOwe,
      theyOwe,
      netBalance,
    }))).toEqual([
      { youOwe: 0, theyOwe: 13.33, netBalance: 13.33 },
      { youOwe: 0, theyOwe: 33.33, netBalance: 33.33 },
    ]);

    const allocations = allocateSettlementsFIFO(
      ids.alice,
      ids.bob,
      sharedExpenses,
      sharedSettlements,
    );
    expect(allocations).toEqual({
      [sharedExpenses[0]._id]: {
        paidAmount: 5,
        remainingAmount: 28.33,
        status: "partially_settled",
      },
      [sharedExpenses[1]._id]: {
        paidAmount: 10,
        remainingAmount: 15,
        status: "partially_settled",
      },
    });

    expect(calculateDashboardSummary(
      ids.alice,
      sharedExpenses,
      sharedSettlements,
      new Date("2026-03-01"),
    )).toEqual({
      netBalance: 46.66,
      youOwe: 0,
      youGet: 46.66,
      thisMonth: 58.34,
      youPaid: 100,
    });

    expect(deriveExpenseStatus(ids.alice, sharedExpenses[0], {
      [ids.bob]: allocations[sharedExpenses[0]._id],
      [ids.cara]: { paidAmount: 0, remainingAmount: 33.33 },
    }).status).toBe("partially_settled");
  });
});
