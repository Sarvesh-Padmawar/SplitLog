import cookieParser from "cookie-parser";
import express from "express";
import jwt from "jsonwebtoken";
import request from "supertest";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import Expense from "../../models/Expense.model.js";
import User from "../../models/User.model.js";
import { errorHandler } from "../../middleware/error.middleware.js";
import dashboardRoutes from "./dashboard.routes.js";
import userRoutes from "../users/user.routes.js";
import {
  clearDatabase,
  startInMemoryMongo,
  stopInMemoryMongo,
} from "../../test/integration/mongo.js";

const app = express();
app.use(express.json());
app.use(cookieParser());
app.use("/dashboard", dashboardRoutes);
app.use("/users", userRoutes);
app.use(errorHandler);

const authCookie = (userId) =>
  `jwt=${jwt.sign({ userId: userId.toString() }, process.env.JWT_SECRET)}`;
let userNumber = 0;

const createUser = async (label) => {
  userNumber += 1;
  return User.create({
    name: label,
    username: `${label.toLowerCase()}${userNumber}`,
    email: `${label.toLowerCase()}${userNumber}@example.test`,
  });
};

beforeAll(async () => {
  process.env.JWT_SECRET = "analytics-budget-integration-test-secret";
  await startInMemoryMongo();
}, 120_000);

beforeEach(async () => {
  await clearDatabase();
  userNumber = 0;
});

afterAll(async () => {
  await stopInMemoryMongo();
}, 30_000);

describe("analytics budget and CSV export integration", () => {
  it("persists rupee budgets as paise and serializes current-month analytics", async () => {
    const user = await createUser("BudgetOwner");
    const currentDate = new Date();
    await Expense.create({
      paidBy: user._id,
      totalPaise: 1400,
      splits: [{ user: user._id, amountPaise: 900, status: "accepted" }],
      description: "Current month",
      date: currentDate,
      category: "food",
    });

    const update = await request(app)
      .patch("/users/me/profile")
      .set("Cookie", authCookie(user._id))
      .send({ name: user.name, monthlyBudget: "20.00" })
      .expect(200);
    expect(update.body.user.monthlyBudget).toBe(20);
    expect((await User.findById(user._id).lean()).monthlyBudgetPaise).toBe(2000);

    const analytics = await request(app)
      .get("/dashboard/analytics")
      .set("Cookie", authCookie(user._id))
      .expect(200);
    expect(analytics.body.budget).toMatchObject({
      amount: 20,
      spent: 9,
      remaining: 11,
    });
    expect(JSON.stringify(analytics.body)).not.toMatch(/Paise/);

    const cleared = await request(app)
      .patch("/users/me/profile")
      .set("Cookie", authCookie(user._id))
      .send({ name: user.name, monthlyBudget: null })
      .expect(200);
    expect(cleared.body.user.monthlyBudget).toBeNull();
    expect((await User.findById(user._id).lean()).monthlyBudgetPaise).toBeNull();
  });

  it("requires authentication and exports only caller-owned active expenses with safe CSV", async () => {
    const owner = await createUser("ExportOwner");
    const other = await createUser("OtherOwner");
    await Expense.create([
      {
        paidBy: owner._id,
        totalPaise: 1234,
        splits: [{ user: owner._id, amountPaise: 1234, status: "accepted" }],
        description: '=SUM("a,b")',
        date: new Date(),
        category: "food",
      },
      {
        paidBy: other._id,
        totalPaise: 500,
        splits: [{ user: other._id, amountPaise: 500, status: "accepted" }],
        description: "Private expense",
        date: new Date(),
        category: "other",
      },
    ]);

    await request(app).get("/dashboard/analytics/export.csv").expect(401);
    const response = await request(app)
      .get("/dashboard/analytics/export.csv")
      .set("Cookie", authCookie(owner._id))
      .expect(200)
      .expect("Content-Type", /text\/csv/)
      .expect("Content-Disposition", /attachment/);

    expect(response.text.startsWith("\uFEFF")).toBe(true);
    expect(response.text).toContain('"\'=SUM(""a,b"")"');
    expect(response.text).toContain('"12.34"');
    expect(response.text).not.toContain("Private expense");
    expect(response.text).not.toMatch(/Paise/);

    await request(app)
      .get(`/dashboard/analytics/export.csv?groupId=${"64a000000000000000000002"}`)
      .set("Cookie", authCookie(owner._id))
      .expect(403);
  });
});
