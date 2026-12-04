import cookieParser from "cookie-parser";
import express from "express";
import jwt from "jsonwebtoken";
import request from "supertest";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  expenseFindById: vi.fn(),
  expenseFindOne: vi.fn(),
  revisionFind: vi.fn(),
  groupFindById: vi.fn(),
}));

vi.mock("../../models/Expense.model.js", () => ({
  default: {
    findById: mocks.expenseFindById,
    findOne: mocks.expenseFindOne,
  },
}));

vi.mock("../../models/ExpenseRevision.model.js", () => ({
  default: { find: mocks.revisionFind },
}));

vi.mock("../../models/Group.model.js", () => ({
  default: { findById: mocks.groupFindById },
}));

import expenseRoutes from "./expense.routes.js";

const payerId = "64a000000000000000000001";
const friendId = "64a000000000000000000002";
const outsiderId = "64a000000000000000000003";
const expenseId = "64a000000000000000000004";

const app = express();
app.use(express.json());
app.use(cookieParser());
app.use("/expenses", expenseRoutes);

const authCookie = (userId) =>
  `jwt=${jwt.sign({ userId }, process.env.JWT_SECRET)}`;

const revisionQuery = (result) => {
  const query = {
    sort: vi.fn(),
    populate: vi.fn(),
    lean: vi.fn(),
  };
  query.sort.mockReturnValue(query);
  query.populate.mockReturnValue(query);
  query.lean.mockResolvedValue(result);
  return query;
};

const expectNoPaiseKeys = (value) => {
  if (Array.isArray(value)) {
    value.forEach(expectNoPaiseKeys);
    return;
  }
  if (!value || typeof value !== "object") return;
  for (const [key, child] of Object.entries(value)) {
    expect(key).not.toMatch(/Paise$/);
    expectNoPaiseKeys(child);
  }
};

describe("expense revision history endpoint", () => {
  beforeAll(() => {
    process.env.JWT_SECRET = "test-only-secret";
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("requires authentication and validates the expense ObjectId", async () => {
    await request(app).get(`/expenses/${expenseId}/revisions`).expect(401);
    await request(app)
      .get("/expenses/not-an-object-id/revisions")
      .set("Cookie", authCookie(payerId))
      .expect(400);

    expect(mocks.expenseFindById).not.toHaveBeenCalled();
  });

  it("authorizes a participant and returns deleted-expense history in rupees", async () => {
    mocks.expenseFindById.mockReturnValue({
      select: vi.fn().mockResolvedValue({
        _id: expenseId,
        paidBy: payerId,
        group: null,
        deletedAt: new Date(),
        splits: [{ user: friendId }],
      }),
    });
    mocks.revisionFind.mockReturnValue(
      revisionQuery([
        {
          expenseId,
          revisionNumber: 1,
          action: "created",
          actor: { name: "Payer" },
          before: null,
          after: {
            totalPaise: 1000,
            splits: [{ user: friendId, amountPaise: 1000 }],
          },
        },
      ]),
    );

    const response = await request(app)
      .get(`/expenses/${expenseId}/revisions`)
      .set("Cookie", authCookie(friendId))
      .expect(200);

    expect(response.body.revisions[0].after).toEqual({
      totalAmount: 10,
      splits: [{ user: friendId, amount: 10 }],
    });
    expectNoPaiseKeys(response.body);
    expect(mocks.revisionFind).toHaveBeenCalledWith({ expenseId });
  });

  it("rejects outsiders and returns 404 for deleted expense details", async () => {
    mocks.expenseFindById.mockReturnValue({
      select: vi.fn().mockResolvedValue({
        _id: expenseId,
        paidBy: payerId,
        group: null,
        splits: [{ user: friendId }],
      }),
    });

    await request(app)
      .get(`/expenses/${expenseId}/revisions`)
      .set("Cookie", authCookie(outsiderId))
      .expect(403);

    const detailQuery = {
      populate: vi.fn(),
      then: (resolve) => resolve(null),
    };
    detailQuery.populate.mockReturnValue(detailQuery);
    mocks.expenseFindOne.mockReturnValue(detailQuery);

    await request(app)
      .get(`/expenses/${expenseId}`)
      .set("Cookie", authCookie(payerId))
      .expect(404);
  });

  it("allows a group member to read history without being a split participant", async () => {
    const groupId = "64a000000000000000000005";
    mocks.expenseFindById.mockReturnValue({
      select: vi.fn().mockResolvedValue({
        _id: expenseId,
        paidBy: payerId,
        group: groupId,
        splits: [{ user: friendId }],
      }),
    });
    mocks.groupFindById.mockReturnValue({
      select: vi.fn().mockResolvedValue({
        members: [{ user: outsiderId, status: "active" }],
      }),
    });
    mocks.revisionFind.mockReturnValue(revisionQuery([]));

    await request(app)
      .get(`/expenses/${expenseId}/revisions`)
      .set("Cookie", authCookie(outsiderId))
      .expect(200, { revisions: [] });
  });
});
