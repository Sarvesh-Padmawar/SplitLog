import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  userFindById: vi.fn(),
  friendshipFindOne: vi.fn(),
  expenseFind: vi.fn(),
  settlementFind: vi.fn(),
}));

vi.mock("../models/User.model.js", () => ({
  default: { findById: mocks.userFindById },
}));

vi.mock("../models/Friendship.model.js", () => ({
  default: { findOne: mocks.friendshipFindOne },
}));

vi.mock("../models/Expense.model.js", () => ({
  default: { find: mocks.expenseFind },
}));

vi.mock("../models/Settlement.model.js", () => ({
  default: { find: mocks.settlementFind },
}));

import { getLedgerWithFriend } from "./ledger.controller.js";

const ids = {
  alice: "aaaaaaaaaaaaaaaaaaaaaaaa",
  bob: "bbbbbbbbbbbbbbbbbbbbbbbb",
  cara: "cccccccccccccccccccccccc",
};

const makeExpense = (id, paidBy, splits, date, totalPaise) => {
  const document = {
    _id: id,
    paidBy,
    splits,
    date: new Date(date),
    totalPaise,
  };
  document.toObject = () => ({
    _id: document._id,
    paidBy: document.paidBy,
    splits: document.splits,
    date: document.date,
    totalPaise: document.totalPaise,
  });
  return document;
};

const expenses = [
  makeExpense(
    "111111111111111111111111",
    { _id: ids.alice, name: "Alice" },
    [
      { user: { _id: ids.alice }, amountPaise: 3334, status: "accepted" },
      { user: { _id: ids.bob }, amountPaise: 3333, status: "accepted" },
      { user: { _id: ids.cara }, amountPaise: 3333, status: "accepted" },
    ],
    "2026-03-01",
    10000,
  ),
  makeExpense(
    "222222222222222222222222",
    { _id: ids.bob, name: "Bob" },
    [
      { user: { _id: ids.bob }, amountPaise: 2500, status: "accepted" },
      { user: { _id: ids.alice }, amountPaise: 2500, status: "accepted" },
    ],
    "2026-03-02",
    5000,
  ),
  {
    ...makeExpense(
      "333333333333333333333333",
      { _id: ids.alice, name: "Alice" },
      [
        { user: { _id: ids.alice }, amountPaise: 990000, status: "accepted" },
        { user: { _id: ids.bob }, amountPaise: 10000, status: "accepted" },
      ],
      "2026-03-03",
      1000000,
    ),
    deletedAt: new Date("2026-03-03T00:00:00.000Z"),
  },
];

const settlements = [
  {
    _id: "aaaaaaaaaaaaaaaaaaaaaaa1",
    from: ids.bob,
    to: ids.alice,
    status: "accepted",
    amountPaise: 500,
    expenses: [expenses[0]._id],
    allocations: [{ expense: expenses[0]._id, amountPaise: 500 }],
  },
  {
    _id: "aaaaaaaaaaaaaaaaaaaaaaa2",
    from: ids.alice,
    to: ids.bob,
    status: "accepted",
    amountPaise: 1000,
    expenses: [expenses[1]._id],
    allocations: [{ expense: expenses[1]._id, amountPaise: 1000 }],
  },
];

const populateSortQuery = (result) => ({
  populate: vi.fn().mockReturnThis(),
  sort: vi.fn().mockResolvedValue(result),
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.userFindById.mockReturnValue({
    select: vi.fn().mockResolvedValue({
      _id: ids.bob,
      name: "Bob",
      username: "bob123",
      avatar: "",
    }),
  });
  mocks.friendshipFindOne.mockResolvedValue({ _id: "friendship-id" });
  mocks.expenseFind.mockImplementation((filter) =>
    populateSortQuery(
      expenses.filter(
        (expense) => filter.deletedAt !== null || expense.deletedAt == null,
      ),
    ),
  );
  mocks.settlementFind.mockReturnValue(populateSortQuery(settlements));
});

describe("ledger response rupee characterization", () => {
  it("preserves current balances and per-expense settlement details", async () => {
    const response = await new Promise((resolve, reject) => {
      const res = {
        status: vi.fn().mockReturnThis(),
        json: vi.fn(resolve),
      };
      getLedgerWithFriend(
        { user: ids.alice, params: { friendId: ids.bob } },
        res,
        reject,
      );
    });

    expect(response.youOwe).toBe(0);
    expect(response.theyOwe).toBe(13.33);
    expect(response.netBalance).toBe(13.33);
    expect(response.expenses.map((item) => ({
      amount: item.amount,
      splitAmount: item.splitAmount,
      paidAmount: item.paidAmount,
      remainingAmount: item.remainingAmount,
      status: item.status,
    }))).toEqual([
      {
        amount: 50,
        splitAmount: 25,
        paidAmount: 10,
        remainingAmount: 15,
        status: "partially_settled",
      },
      {
        amount: 100,
        splitAmount: 33.33,
        paidAmount: 5,
        remainingAmount: 28.33,
        status: "partially_settled",
      },
    ]);
    expect(mocks.expenseFind).toHaveBeenCalledWith(
      expect.objectContaining({ deletedAt: null }),
    );
  });
});
