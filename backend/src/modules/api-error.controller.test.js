import express from "express";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { ApiError } from "../utils/ApiError.js";

const mocks = vi.hoisted(() => ({
  authenticateUser: vi.fn(),
  generateToken: vi.fn(),
  createUser: vi.fn(),
  getUserById: vi.fn(),
  verifyEmailToken: vi.fn(),
  createAndSendVerificationToken: vi.fn(),
  createAndSendPasswordResetToken: vi.fn(),
  resetUserPassword: vi.fn(),
  verifyGoogleToken: vi.fn(),
  linkOrCreateGoogleUser: vi.fn(),
  completeUserProfile: vi.fn(),
  createExpense: vi.fn(),
  respondToExpenseSplit: vi.fn(),
  updateExpense: vi.fn(),
  removeExpense: vi.fn(),
  fetchExpenseDetails: vi.fn(),
}));

vi.mock("./auth/auth.service.js", () => ({
  authenticateUser: mocks.authenticateUser,
  createUser: mocks.createUser,
  getUserById: mocks.getUserById,
  verifyEmailToken: mocks.verifyEmailToken,
  createAndSendVerificationToken: mocks.createAndSendVerificationToken,
  createAndSendPasswordResetToken: mocks.createAndSendPasswordResetToken,
  resetUserPassword: mocks.resetUserPassword,
}));

vi.mock("./auth/googleAuth.service.js", () => ({
  verifyGoogleToken: mocks.verifyGoogleToken,
  linkOrCreateGoogleUser: mocks.linkOrCreateGoogleUser,
  completeUserProfile: mocks.completeUserProfile,
}));

vi.mock("./auth/auth.utils.js", () => ({
  generateToken: mocks.generateToken,
}));

vi.mock("./expenses/expense.service.js", () => ({
  createExpense: mocks.createExpense,
  respondToExpenseSplit: mocks.respondToExpenseSplit,
  updateExpense: mocks.updateExpense,
  removeExpense: mocks.removeExpense,
  fetchExpenseDetails: mocks.fetchExpenseDetails,
}));

import { loginUser } from "./auth/auth.controller.js";
import {
  editExpense,
  getExpenseById,
} from "./expenses/expense.controller.js";

const requestController = async (method, path, handler, body = {}) => {
  const app = express();
  app.use(express.json());
  app[method](path, (req, res) => {
    req.user = "64a000000000000000000001";
    return handler(req, res);
  });

  const server = await new Promise((resolve) => {
    const listeningServer = app.listen(0, "127.0.0.1", () => {
      resolve(listeningServer);
    });
  });

  try {
    const response = await fetch(
      `http://127.0.0.1:${server.address().port}${path.replace(":expenseId", "64a000000000000000000002")}`,
      {
        method: method.toUpperCase(),
        headers: { "content-type": "application/json" },
        body: method === "get" ? undefined : JSON.stringify(body),
      },
    );

    return {
      status: response.status,
      body: await response.json(),
    };
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
};

describe("ApiError through real controllers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns 401 and the wrong-password message from login", async () => {
    mocks.authenticateUser.mockRejectedValue(
      new ApiError(401, "Invalid credentials"),
    );

    const response = await requestController(
      "post",
      "/login",
      loginUser,
      { emailOrUsername: "person@example.test", password: "wrong-password" },
    );

    expect(response.status).toBe(401);
    expect(response.body.message).toBe("Invalid credentials");
  });

  it("returns 403 and the unverified-email message from login", async () => {
    const message =
      "Please verify your email before logging in. Check your inbox or request a new verification link.";
    mocks.authenticateUser.mockRejectedValue(new ApiError(403, message));

    const response = await requestController(
      "post",
      "/login",
      loginUser,
      { emailOrUsername: "person@example.test", password: "correct-password" },
    );

    expect(response.status).toBe(403);
    expect(response.body.message).toBe(message);
  });

  it("returns 404 and the expense-not-found message", async () => {
    mocks.fetchExpenseDetails.mockRejectedValue(
      new ApiError(404, "Expense not found"),
    );

    const response = await requestController(
      "get",
      "/expenses/:expenseId",
      getExpenseById,
    );

    expect(response.status).toBe(404);
    expect(response.body.message).toBe("Expense not found");
  });

  it("returns 409 and the settlement-lock message when editing an expense", async () => {
    const message = "Cannot edit expense after a settlement has been made";
    mocks.updateExpense.mockRejectedValue(new ApiError(409, message));

    const response = await requestController(
      "put",
      "/expenses/:expenseId",
      editExpense,
      { totalAmount: 100, splits: [] },
    );

    expect(response.status).toBe(409);
    expect(response.body.message).toBe(message);
  });

  it("returns 403 and the access-denied message for an expense", async () => {
    mocks.fetchExpenseDetails.mockRejectedValue(
      new ApiError(403, "Access denied"),
    );

    const response = await requestController(
      "get",
      "/expenses/:expenseId",
      getExpenseById,
    );

    expect(response.status).toBe(403);
    expect(response.body.message).toBe("Access denied");
  });
});
