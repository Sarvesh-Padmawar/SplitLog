import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  groupFindOne: vi.fn(),
  groupFindById: vi.fn(),
  expenseFind: vi.fn(),
  settlementFind: vi.fn(),
  getCache: vi.fn(),
  setCache: vi.fn(),
}));

vi.mock("../../models/Group.model.js", () => ({
  default: {
    findOne: mocks.groupFindOne,
    findById: mocks.groupFindById,
  },
}));

vi.mock("../../models/Expense.model.js", () => ({
  default: {
    find: mocks.expenseFind,
  },
}));

vi.mock("../../models/Settlement.model.js", () => ({
  default: {
    find: mocks.settlementFind,
  },
}));

vi.mock("../../utils/cache.js", () => ({
  getCache: mocks.getCache,
  setCache: mocks.setCache,
}));

import { calculateGroupBalances } from "./group.service.js";

const ids = {
  alice: "aaaaaaaaaaaaaaaaaaaaaaaa",
  bob: "bbbbbbbbbbbbbbbbbbbbbbbb",
  cara: "cccccccccccccccccccccccc",
};

const group = {
  _id: "dddddddddddddddddddddddd",
  balanceVersion: 1,
  members: [
    { user: { _id: ids.alice, name: "Alice", email: "alice@example.test" }, status: "active" },
    { user: { _id: ids.bob, name: "Bob", email: "bob@example.test" }, status: "active" },
    { user: { _id: ids.cara, name: "Cara", email: "cara@example.test" }, status: "active" },
  ],
};

const expenses = [
  {
    _id: "111111111111111111111111",
    paidBy: ids.alice,
    splits: [
    { user: ids.alice, amountPaise: 3334, status: "accepted" },
    { user: ids.bob, amountPaise: 3333, status: "accepted" },
    { user: ids.cara, amountPaise: 3333, status: "accepted" },
    ],
  },
  {
    _id: "222222222222222222222222",
    paidBy: ids.bob,
    splits: [
    { user: ids.bob, amountPaise: 2500, status: "accepted" },
    { user: ids.alice, amountPaise: 2500, status: "accepted" },
    ],
  },
  {
    _id: "333333333333333333333333",
    paidBy: ids.alice,
    deletedAt: new Date("2026-03-03T00:00:00.000Z"),
    splits: [
      { user: ids.alice, amountPaise: 990000, status: "accepted" },
      { user: ids.bob, amountPaise: 10000, status: "accepted" },
    ],
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  mocks.groupFindOne.mockReturnValue({
    populate: vi.fn().mockResolvedValue(group),
  });
  mocks.groupFindById.mockReturnValue({
    select: vi.fn().mockResolvedValue({ balanceVersion: 1 }),
  });
  mocks.expenseFind.mockImplementation((filter) =>
    Promise.resolve(
      expenses.filter(
        (expense) => filter.deletedAt !== null || expense.deletedAt == null,
      ),
    ),
  );
  mocks.settlementFind.mockResolvedValue([
    {
      from: ids.bob,
      to: ids.alice,
      group: group._id,
      status: "accepted",
      expenses: [expenses[0]._id],
      allocations: [{ expense: expenses[0]._id, amountPaise: 500 }],
    },
  ]);
  mocks.getCache.mockResolvedValue(null);
  mocks.setCache.mockResolvedValue(undefined);
});

describe("group balance rupee characterization", () => {
  it("preserves group totals, member balances, and recommended settlements", async () => {
    const result = await calculateGroupBalances(ids.alice, group._id);

    expect(result.totalExpenses).toBe(150);
    expect(result.memberBalances.map(({ user, balance }) => ({
      name: user.name,
      balance,
    }))).toEqual([
      { name: "Alice", balance: 36.66 },
      { name: "Bob", balance: -3.33 },
      { name: "Cara", balance: -33.33 },
    ]);
    expect(result.settlements.map(({ from, to, amount }) => ({
      from: from.name,
      to: to.name,
      amount,
    }))).toEqual([
      { from: "Cara", to: "Alice", amount: 33.33 },
      { from: "Bob", to: "Alice", amount: 3.33 },
    ]);
    expect(mocks.expenseFind).toHaveBeenCalledWith(
      expect.objectContaining({ group: group._id, deletedAt: null }),
    );
  });
});
