import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  expenseFind: vi.fn(),
  expenseCountDocuments: vi.fn(),
  groupFindOne: vi.fn(),
  friendshipFindOne: vi.fn(),
  settlementFind: vi.fn(),
  settlementCountDocuments: vi.fn(),
}));

vi.mock("../../models/Expense.model.js", () => ({
  default: {
    find: mocks.expenseFind,
    countDocuments: mocks.expenseCountDocuments,
  },
}));

vi.mock("../../models/Group.model.js", () => ({
  default: { findOne: mocks.groupFindOne },
}));

vi.mock("../../models/Friendship.model.js", () => ({
  default: { findOne: mocks.friendshipFindOne },
}));

vi.mock("../../models/Settlement.model.js", () => ({
  default: {
    find: mocks.settlementFind,
    countDocuments: mocks.settlementCountDocuments,
  },
}));

import { getMyExpenses } from "../../controllers/myexpense.controller.js";
import { fetchExpenseHistoryWithFriend } from "../history/history.service.js";
import { getGroupExpenses } from "../group/group.service.js";

const payerId = "aaaaaaaaaaaaaaaaaaaaaaaa";
const friendId = "bbbbbbbbbbbbbbbbbbbbbbbb";
const groupId = "cccccccccccccccccccccccc";

const fixture = [
  {
    _id: "111111111111111111111111",
    paidBy: { _id: payerId },
    group: groupId,
    totalPaise: 1000,
    currency: "INR",
    description: "Active",
    date: new Date("2026-03-01T00:00:00.000Z"),
    splits: [{ user: { _id: friendId }, amountPaise: 1000, status: "accepted" }],
    toObject() {
      return {
        ...this,
        paidBy: { _id: payerId },
        splits: this.splits,
      };
    },
  },
  {
    _id: "222222222222222222222222",
    paidBy: { _id: payerId },
    group: groupId,
    totalPaise: 990000,
    currency: "INR",
    description: "Deleted",
    date: new Date("2026-03-02T00:00:00.000Z"),
    deletedAt: new Date("2026-03-03T00:00:00.000Z"),
    splits: [{ user: { _id: friendId }, amountPaise: 990000, status: "accepted" }],
    toObject() {
      return { ...this };
    },
  },
];

const activeResult = (filter) =>
  fixture.filter(
    (expense) => filter.deletedAt !== null || expense.deletedAt == null,
  );

const makeQuery = (result) => {
  const query = {
    populate: vi.fn(),
    sort: vi.fn(),
    skip: vi.fn(),
    limit: vi.fn(),
    lean: vi.fn(),
    then: (resolve, reject) => Promise.resolve(result).then(resolve, reject),
  };
  for (const method of ["populate", "sort", "skip", "limit"]) {
    query[method].mockReturnValue(query);
  }
  query.lean.mockResolvedValue(result);
  return query;
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.expenseFind.mockImplementation((filter) =>
    makeQuery(activeResult(filter)),
  );
  mocks.expenseCountDocuments.mockImplementation((filter) =>
    Promise.resolve(activeResult(filter).length),
  );
  mocks.groupFindOne.mockResolvedValue({
    members: [
      { user: payerId, status: "active" },
      { user: friendId, status: "active" },
    ],
  });
  mocks.friendshipFindOne.mockReturnValue({
    lean: vi.fn().mockResolvedValue({ _id: "friendship" }),
  });
  mocks.settlementFind.mockImplementation(() => makeQuery([]));
  mocks.settlementCountDocuments.mockResolvedValue(0);
});

describe("active Expense query coverage", () => {
  it.each([
    ["my expense list", async () => {
      const next = vi.fn();
      const responseDone = new Promise((resolve, reject) => {
        getMyExpenses(
          { user: payerId, query: {} },
          {
            status: vi.fn().mockReturnThis(),
            json: vi.fn(resolve),
          },
          (error) => {
            next(error);
            reject(error);
          },
        );
      });
      const responseBody = await responseDone;
      expect(next).not.toHaveBeenCalled();
      return responseBody;
    }],
    ["group expense list", () =>
      getGroupExpenses(payerId, groupId)],
    ["friend history", () =>
      fetchExpenseHistoryWithFriend({
        userId: payerId,
        friendId,
        queryParams: {},
      })],
  ])("excludes tombstones from the %s", async (_path, readPath) => {
    const result = await readPath();

    expect(mocks.expenseFind).toHaveBeenCalledWith(
      expect.objectContaining({ deletedAt: null }),
    );
    if (mocks.expenseCountDocuments.mock.calls.length > 0) {
      expect(mocks.expenseCountDocuments).toHaveBeenCalledWith(
        expect.objectContaining({ deletedAt: null }),
      );
    }
    expect(JSON.stringify(result)).not.toContain("Deleted");
  });
});
