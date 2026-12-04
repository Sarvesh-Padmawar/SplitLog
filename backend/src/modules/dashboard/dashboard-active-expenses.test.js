import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  expenseFind: vi.fn(),
  settlementFind: vi.fn(),
  userFindById: vi.fn(),
  getCache: vi.fn(),
  setCache: vi.fn(),
}));

vi.mock("../../models/Expense.model.js", () => ({
  default: { find: mocks.expenseFind },
}));

vi.mock("../../models/Settlement.model.js", () => ({
  default: { find: mocks.settlementFind },
}));

vi.mock("../../models/User.model.js", () => ({
  default: { findById: mocks.userFindById },
}));

vi.mock("../../utils/cache.js", () => ({
  getCache: mocks.getCache,
  setCache: mocks.setCache,
}));

import {
  fetchChartData,
  fetchDashboardSummary,
  fetchRecentTransactions,
} from "./dashboard.service.js";

const userId = "aaaaaaaaaaaaaaaaaaaaaaaa";
const fixture = [
  {
    _id: "111111111111111111111111",
    paidBy: { _id: userId },
    totalPaise: 1000,
    category: "food",
    description: "Active",
    date: new Date("2026-03-01T00:00:00.000Z"),
    splits: [{ user: userId, amountPaise: 1000, status: "accepted" }],
  },
  {
    _id: "222222222222222222222222",
    paidBy: { _id: userId },
    totalPaise: 990000,
    category: "food",
    description: "Deleted",
    date: new Date("2026-03-02T00:00:00.000Z"),
    deletedAt: new Date("2026-03-03T00:00:00.000Z"),
    splits: [{ user: userId, amountPaise: 990000, status: "accepted" }],
  },
];

const queryFor = (filter) => {
  const active = fixture.filter(
    (expense) => filter.deletedAt !== null || expense.deletedAt == null,
  );
  const query = {
    populate: vi.fn(),
    select: vi.fn(),
    lean: vi.fn(),
    then: (resolve, reject) => Promise.resolve(active).then(resolve, reject),
  };
  query.populate.mockReturnValue(query);
  query.select.mockReturnValue(query);
  query.lean.mockReturnValue(query);
  return query;
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.expenseFind.mockImplementation(queryFor);
  const settlementQuery = {
    populate: vi.fn(),
    then: (resolve, reject) => Promise.resolve([]).then(resolve, reject),
  };
  settlementQuery.populate.mockReturnValue(settlementQuery);
  mocks.settlementFind.mockReturnValue(settlementQuery);
  mocks.userFindById.mockReturnValue({
    select: vi.fn().mockReturnValue({
      lean: vi.fn().mockResolvedValue({ dashboardSummaryVersion: 0 }),
    }),
  });
  mocks.getCache.mockResolvedValue(null);
  mocks.setCache.mockResolvedValue(undefined);
});

describe("dashboard active expense reads", () => {
  it.each([
    ["summary", fetchDashboardSummary],
    ["recent transactions", fetchRecentTransactions],
    ["chart", fetchChartData],
  ])("excludes tombstones from %s", async (_path, readPath) => {
    const result = await readPath({ userId });

    expect(mocks.expenseFind).toHaveBeenCalledWith(
      expect.objectContaining({ deletedAt: null }),
    );
    expect(JSON.stringify(result)).not.toContain("Deleted");
  });
});
