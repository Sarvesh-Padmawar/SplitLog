import cookieParser from "cookie-parser";
import express from "express";
import jwt from "jsonwebtoken";
import request from "supertest";
import { beforeAll, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  expenseCreate: vi.fn(),
}));

vi.mock("../../models/Expense.model.js", () => ({
  default: { create: mocks.expenseCreate },
}));

import expenseRoutes from "./expense.routes.js";

const payerId = "64a000000000000000000001";
const friendOneId = "64a000000000000000000002";
const friendTwoId = "64a000000000000000000003";
const app = express();
app.use(express.json());
app.use(cookieParser());
app.use("/expenses", expenseRoutes);

const authCookie = () =>
  `jwt=${jwt.sign({ userId: payerId }, process.env.JWT_SECRET)}`;

describe("POST /expenses/split-preview", () => {
  beforeAll(() => {
    process.env.JWT_SECRET = "test-only-secret";
  });

  it("returns rupee amounts from paise-exact allocations for every strategy", async () => {
    const participants = [payerId, friendOneId, friendTwoId];
    const cases = [
      {
        strategy: "equal",
        inputs: undefined,
      },
      {
        strategy: "exact",
        inputs: { [payerId]: 334, [friendOneId]: 333, [friendTwoId]: 333 },
      },
      {
        strategy: "percent",
        inputs: { [payerId]: 3334, [friendOneId]: 3333, [friendTwoId]: 3333 },
      },
      {
        strategy: "shares",
        inputs: { [payerId]: 1, [friendOneId]: 1, [friendTwoId]: 1 },
      },
    ];

    for (const testCase of cases) {
      const response = await request(app)
        .post("/expenses/split-preview")
        .set("Cookie", authCookie())
        .send({
          totalAmount: 10,
          participants,
          ...testCase,
        })
        .expect(200);

      expect(response.body.splits).toEqual([
        { userId: payerId, amount: 3.34 },
        { userId: friendOneId, amount: 3.33 },
        { userId: friendTwoId, amount: 3.33 },
      ]);
    }

    expect(mocks.expenseCreate).not.toHaveBeenCalled();
  });

  it("returns 400 for invalid allocation input and 401 without authentication", async () => {
    await request(app)
      .post("/expenses/split-preview")
      .set("Cookie", authCookie())
      .send({
        totalAmount: 10,
        participants: [payerId, friendOneId],
        strategy: "percent",
        inputs: { [payerId]: 5000, [friendOneId]: 4999 },
      })
      .expect(400);

    await request(app)
      .post("/expenses/split-preview")
      .send({
        totalAmount: 10,
        participants: [payerId],
        strategy: "equal",
      })
      .expect(401);

    expect(mocks.expenseCreate).not.toHaveBeenCalled();
  });
});
