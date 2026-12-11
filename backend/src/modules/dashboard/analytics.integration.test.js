import cookieParser from "cookie-parser";
import express from "express";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import request from "supertest";
import fc from "fast-check";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import Expense from "../../models/Expense.model.js";
import Friendship from "../../models/Friendship.model.js";
import Group from "../../models/Group.model.js";
import Settlement from "../../models/Settlement.model.js";
import User from "../../models/User.model.js";
import { errorHandler } from "../../middleware/error.middleware.js";
import dashboardRoutes from "./dashboard.routes.js";
import { analyticsReference } from "./analytics.reference.helper.js";
import {
  clearDatabase,
  startInMemoryMongo,
  stopInMemoryMongo,
} from "../../test/integration/mongo.js";

const app = express();
app.use(cookieParser());
app.use("/dashboard", dashboardRoutes);
app.use(errorHandler);

const authCookie = (userId) =>
  `jwt=${jwt.sign({ userId: userId.toString() }, process.env.JWT_SECRET)}`;
let fixtureNumber = 0;

const createUser = async (label) => {
  fixtureNumber += 1;
  return User.create({
    name: label,
    username: `${label.toLowerCase()}${fixtureNumber}`.slice(0, 30),
    email: `${label.toLowerCase()}${fixtureNumber}@example.test`,
  });
};

const createExpense = async ({
  paidBy,
  group = null,
  splits,
  date,
  category = "other",
  description = "Expense",
  totalPaise = splits.reduce((total, split) => total + split.amountPaise, 0),
  deletedAt = null,
}) =>
  Expense.create({
    paidBy,
    group,
    totalPaise,
    splits,
    date: new Date(date),
    category,
    description,
    deletedAt,
  });

const rawLedger = async () => ({
  expenses: await Expense.find({}).lean(),
  settlements: await Settlement.find({}).lean(),
  groups: await Group.find({}).lean(),
});

const expectNoPaiseKeys = (value) => {
  if (Array.isArray(value)) {
    value.forEach(expectNoPaiseKeys);
    return;
  }
  if (!value || typeof value !== "object") return;
  for (const [key, child] of Object.entries(value)) {
    expect(key).not.toMatch(/Paise$/);
    if (typeof child === "number") {
      expect(Number(child.toFixed(2))).toBe(child);
    }
    expectNoPaiseKeys(child);
  }
};

beforeAll(async () => {
  process.env.JWT_SECRET = "analytics-integration-test-secret";
  await startInMemoryMongo();
}, 120_000);

beforeEach(async () => {
  await clearDatabase();
  fixtureNumber = 0;
});

afterAll(async () => {
  await stopInMemoryMongo();
}, 30_000);

describe("GET /dashboard/analytics", () => {
  it("requires authentication and validates query parameters", async () => {
    await request(app).get("/dashboard/analytics").expect(401);
    await request(app)
      .get("/dashboard/analytics?from=2026-02-30&to=2026-03-31")
      .set("Cookie", authCookie("64a000000000000000000001"))
      .expect(400);
    await request(app)
      .get("/dashboard/analytics?from=2024-01-01&to=2026-02-01")
      .set("Cookie", authCookie("64a000000000000000000001"))
      .expect(400);
    await request(app)
      .get("/dashboard/analytics?tz=Not/AZone")
      .set("Cookie", authCookie("64a000000000000000000001"))
      .expect(400);
    await request(app)
      .get("/dashboard/analytics?groupId=bad")
      .set("Cookie", authCookie("64a000000000000000000001"))
      .expect(400);
    await request(app)
      .get("/dashboard/analytics?friendId=bad")
      .set("Cookie", authCookie("64a000000000000000000001"))
      .expect(400);
  });

  it("matches the independent oracle on a ledger with accepted, pending, rejected, and deleted data", async () => {
    const [owner, friend, outsider] = await Promise.all([
      createUser("Owner"),
      createUser("Friend"),
      createUser("Outsider"),
    ]);
    const group = await Group.create({
      name: "Analytics group",
      createdBy: owner._id,
      members: [
        { user: owner._id, status: "active" },
        { user: friend._id, status: "left" },
      ],
    });
    await Friendship.create({ user1: owner._id, user2: friend._id });

    await createExpense({
      paidBy: owner._id,
      splits: [
        { user: owner._id, amountPaise: 2000, status: "accepted" },
        { user: friend._id, amountPaise: 3000, status: "accepted" },
      ],
      date: "2026-03-04T12:00:00.000Z",
      category: "food",
      description: "Lunch",
    });
    await createExpense({
      paidBy: friend._id,
      group: group._id,
      splits: [
        { user: owner._id, amountPaise: 1050, status: "accepted" },
        { user: friend._id, amountPaise: 3950, status: "accepted" },
      ],
      date: "2026-03-12T12:00:00.000Z",
      category: "travel",
      description: "Train",
      totalPaise: 5000,
    });
    await createExpense({
      paidBy: owner._id,
      splits: [
        { user: owner._id, amountPaise: 1500, status: "accepted" },
        { user: friend._id, amountPaise: 2500, status: "pending" },
      ],
      date: "2026-03-18T12:00:00.000Z",
      category: "rent",
      description: "Pending friend share",
      totalPaise: 4000,
    });
    await createExpense({
      paidBy: owner._id,
      splits: [
        { user: owner._id, amountPaise: 900, status: "rejected" },
        { user: friend._id, amountPaise: 1100, status: "rejected" },
      ],
      date: "2026-03-20T12:00:00.000Z",
      category: "shopping",
      description: "Rejected",
      totalPaise: 2000,
    });
    await createExpense({
      paidBy: owner._id,
      splits: [{ user: owner._id, amountPaise: 99900, status: "accepted" }],
      date: "2026-03-21T12:00:00.000Z",
      category: "food",
      description: "Tombstone",
      deletedAt: new Date("2026-03-22T00:00:00.000Z"),
    });
    await createExpense({
      paidBy: outsider._id,
      splits: [{ user: outsider._id, amountPaise: 99900, status: "accepted" }],
      date: "2026-03-22T12:00:00.000Z",
      category: "food",
      description: "Other user",
    });
    await createExpense({
      paidBy: outsider._id,
      splits: [
        { user: friend._id, amountPaise: 1000, status: "accepted" },
        { user: outsider._id, amountPaise: 1000, status: "accepted" },
      ],
      date: "2026-03-23T12:00:00.000Z",
      category: "food",
      description: "Not caller's expense",
      totalPaise: 2000,
    });
    await createExpense({
      paidBy: friend._id,
      splits: [
        { user: owner._id, amountPaise: 700, status: "accepted" },
        { user: friend._id, amountPaise: 1300, status: "accepted" },
      ],
      date: "2026-02-15T12:00:00.000Z",
      category: "food",
      description: "Previous period",
    });
    const settlement = await Settlement.create({
      from: owner._id,
      to: friend._id,
      amountPaise: 2500,
      status: "accepted",
    });
    await Settlement.collection.updateOne(
      { _id: settlement._id },
      { $set: { createdAt: new Date("2026-03-15T12:00:00.000Z") } },
    );

    const query = {
      from: "2026-03-01",
      to: "2026-03-31",
      tz: "UTC",
      granularity: "day",
    };
    const response = await request(app)
      .get("/dashboard/analytics")
      .query(query)
      .set("Cookie", authCookie(owner._id))
      .expect(200);
    const { expenses, settlements, groups } = await rawLedger();
    const expected = analyticsReference({
      userId: owner._id.toString(),
      expenses,
      settlements,
      groups,
      ...query,
    });
    expect(response.body).toEqual(expected);
    expectNoPaiseKeys(response.body);
    expect(response.body.totals).toMatchObject({
      spent: 45.5,
      paidOut: 50,
      expenseCount: 3,
    });
    expect(response.body.settlements).toEqual({ paid: 25, received: 0, count: 1 });
  });

  it("matches the oracle for fast-check random ledgers up to 60 expenses", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.record({
            dateIndex: fc.integer({ min: -31, max: 30 }),
            payer: fc.integer({ min: 0, max: 2 }),
            ownStatus: fc.constantFrom("accepted", "pending", "rejected"),
            otherStatus: fc.constantFrom("accepted", "pending", "rejected"),
            ownPaise: fc.integer({ min: 0, max: 100000 }),
            otherPaise: fc.integer({ min: 0, max: 100000 }),
            category: fc.constantFrom("food", "travel", "rent", "shopping", "other"),
            grouped: fc.boolean(),
            tombstone: fc.boolean(),
          }),
          { maxLength: 60 },
        ),
        async (ledger) => {
          await clearDatabase();
          const [owner, friend, outsider] = await Promise.all([
            createUser("RandomOwner"),
            createUser("RandomFriend"),
            createUser("RandomOther"),
          ]);
          const group = await Group.create({
            name: "Random group",
            createdBy: owner._id,
            members: [
              { user: owner._id, status: "active" },
              { user: friend._id, status: "left" },
            ],
          });
          await Friendship.create({ user1: owner._id, user2: friend._id });
          const users = [owner, friend, outsider];
          const expenses = ledger.map((entry, index) => {
            const date = new Date("2026-03-01T12:00:00.000Z");
            date.setUTCDate(date.getUTCDate() + entry.dateIndex);
            return {
              _id: new mongoose.Types.ObjectId(),
              paidBy: users[entry.payer]._id,
              group: entry.grouped ? group._id : null,
              totalPaise: entry.ownPaise + entry.otherPaise,
              splits: [
                { user: owner._id, amountPaise: entry.ownPaise, status: entry.ownStatus },
                { user: friend._id, amountPaise: entry.otherPaise, status: entry.otherStatus },
              ],
              date,
              category: entry.category,
              description: `Random ${index}`,
              deletedAt: entry.tombstone ? new Date("2026-04-01T00:00:00.000Z") : null,
            };
          });
          if (expenses.length) await Expense.collection.insertMany(expenses);

          const query = {
            from: "2026-03-01",
            to: "2026-03-31",
            tz: "UTC",
            granularity: "day",
          };
          const response = await request(app)
            .get("/dashboard/analytics")
            .query(query)
            .set("Cookie", authCookie(owner._id))
            .expect(200);
          const persisted = await rawLedger();
          expect(response.body).toEqual(
            analyticsReference({
              userId: owner._id.toString(),
              ...persisted,
              ...query,
            }),
          );
          const totalPaise = Math.round(response.body.totals.spent * 100);
          for (const field of ["byCategory", "byGroup", "series", "dayOfWeek"]) {
            const fieldTotal = response.body[field].reduce(
              (sum, entry) => sum + Math.round(entry.amount * 100),
              0,
            );
            expect(fieldTotal).toBe(totalPaise);
          }
          const categoryPercent = response.body.byCategory.reduce(
            (sum, entry) => sum + entry.percent,
            0,
          );
          expect(Math.abs(categoryPercent - (totalPaise ? 100 : 0))).toBeLessThanOrEqual(0.13);
        },
      ),
      { numRuns: 8 },
    );
  });

  it("applies friend/group filters and rejects non-members and non-friends", async () => {
    const [owner, friend, outsider] = await Promise.all([
      createUser("FilterOwner"),
      createUser("FilterFriend"),
      createUser("FilterOutsider"),
    ]);
    const group = await Group.create({
      name: "Former member group",
      createdBy: owner._id,
      members: [{ user: owner._id, status: "removed" }],
    });
    await Friendship.create({ user1: owner._id, user2: friend._id });
    await createExpense({
      paidBy: friend._id,
      group: group._id,
      splits: [
        { user: owner._id, amountPaise: 1000, status: "accepted" },
        { user: friend._id, amountPaise: 2000, status: "accepted" },
      ],
      date: "2026-03-11T12:00:00.000Z",
      category: "travel",
      description: "Former member expense",
      totalPaise: 3000,
    });
    await createExpense({
      paidBy: friend._id,
      splits: [
        { user: owner._id, amountPaise: 1234, status: "accepted" },
        { user: friend._id, amountPaise: 4321, status: "accepted" },
      ],
      date: "2026-03-10T12:00:00.000Z",
      category: "food",
    });

    const baseQuery = { from: "2026-03-01", to: "2026-03-31", tz: "UTC" };
    const groupResponse = await request(app)
      .get("/dashboard/analytics")
      .query({ ...baseQuery, groupId: group._id.toString() })
      .set("Cookie", authCookie(owner._id))
      .expect(200);
    expect(groupResponse.body.totals.spent).toBe(10);
    const friendResponse = await request(app)
      .get("/dashboard/analytics")
      .query({ ...baseQuery, friendId: friend._id.toString() })
      .set("Cookie", authCookie(owner._id))
      .expect(200);
    expect(friendResponse.body.totals.spent).toBe(22.34);
    await request(app)
      .get("/dashboard/analytics")
      .query({ ...baseQuery, groupId: (await Group.create({
        name: "Other group",
        createdBy: outsider._id,
        members: [{ user: outsider._id, status: "active" }],
      }))._id.toString() })
      .set("Cookie", authCookie(owner._id))
      .expect(403);
    await request(app)
      .get("/dashboard/analytics")
      .query({ ...baseQuery, friendId: outsider._id.toString() })
      .set("Cookie", authCookie(owner._id))
      .expect(403);
  });

  it("buckets timezone boundaries and returns null for zero previous spend and non-current projection", async () => {
    const owner = await createUser("TimeOwner");
    await createExpense({
      paidBy: owner._id,
      splits: [{ user: owner._id, amountPaise: 900, status: "accepted" }],
      date: "2026-03-31T18:35:00.000Z",
      category: "food",
    });

    const april = await request(app)
      .get("/dashboard/analytics")
      .query({
        from: "2026-04-01",
        to: "2026-04-30",
        tz: "Asia/Kolkata",
        granularity: "day",
      })
      .set("Cookie", authCookie(owner._id))
      .expect(200);
    expect(april.body.totals.spent).toBe(9);
    expect(april.body.series[0].count).toBe(1);
    expect(april.body.change.spentPercent).toBeNull();
    expect(april.body.projection).toBeNull();

    const march = await request(app)
      .get("/dashboard/analytics")
      .query({
        from: "2026-03-01",
        to: "2026-03-31",
        tz: "UTC",
        granularity: "day",
      })
      .set("Cookie", authCookie(owner._id))
      .expect(200);
    expect(march.body.totals.spent).toBe(9);
    expect(march.body.projection).toBeNull();
  });

  it("handles a daylight-saving boundary for America/New_York", async () => {
    const owner = await createUser("DstOwner");
    await createExpense({
      paidBy: owner._id,
      splits: [{ user: owner._id, amountPaise: 2000, status: "accepted" }],
      date: "2026-03-08T06:30:00.000Z",
      category: "travel",
    });
    await createExpense({
      paidBy: owner._id,
      splits: [{ user: owner._id, amountPaise: 3000, status: "accepted" }],
      date: "2026-03-08T07:30:00.000Z",
      category: "travel",
    });

    const response = await request(app)
      .get("/dashboard/analytics")
      .query({
        from: "2026-03-08",
        to: "2026-03-08",
        tz: "America/New_York",
        granularity: "day",
      })
      .set("Cookie", authCookie(owner._id))
      .expect(200);
    expect(response.body.totals.spent).toBe(50);
    expect(response.body.series).toEqual([
      { bucket: "2026-03-08", label: "2026-03-08", amount: 50, count: 2 },
    ]);
  });

  it("fills automatically selected week and month buckets", async () => {
    const owner = await createUser("GranularityOwner");
    const weekly = await request(app)
      .get("/dashboard/analytics")
      .query({ from: "2026-01-01", to: "2026-02-01", tz: "UTC" })
      .set("Cookie", authCookie(owner._id))
      .expect(200);
    expect(weekly.body.series).toHaveLength(5);
    expect(weekly.body.series[0].bucket).toBe("2025-12-29");
    expect(weekly.body.series.every((bucket) => bucket.amount === 0)).toBe(true);

    const monthly = await request(app)
      .get("/dashboard/analytics")
      .query({ from: "2026-01-01", to: "2026-06-30", tz: "UTC" })
      .set("Cookie", authCookie(owner._id))
      .expect(200);
    expect(monthly.body.series).toHaveLength(6);
    expect(monthly.body.series.map((bucket) => bucket.bucket)).toEqual([
      "2026-01",
      "2026-02",
      "2026-03",
      "2026-04",
      "2026-05",
      "2026-06",
    ]);
  });

  it("projects spending only for the current calendar month", async () => {
    const owner = await createUser("ProjectionOwner");
    await createExpense({
      paidBy: owner._id,
      splits: [{ user: owner._id, amountPaise: 1250, status: "accepted" }],
      date: new Date().toISOString(),
      category: "food",
    });
    const response = await request(app)
      .get("/dashboard/analytics")
      .set("Cookie", authCookie(owner._id))
      .expect(200);
    expect(response.body.projection).toMatchObject({
      daysInMonth: expect.any(Number),
      projectedSpend: expect.any(Number),
      basis: "average daily spend so far",
    });
    expect(response.body.projection.daysElapsed).toBeGreaterThanOrEqual(1);
    expect(response.body.projection.projectedSpend).toBeGreaterThanOrEqual(12.5);
  });
});
