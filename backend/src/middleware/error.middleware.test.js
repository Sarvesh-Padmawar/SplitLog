import { afterAll, describe, expect, it } from "vitest";
import { errorHandler } from "./error.middleware.js";
import { ApiError } from "../utils/ApiError.js";

const originalNodeEnv = process.env.NODE_ENV;

afterAll(() => {
  if (originalNodeEnv === undefined) {
    delete process.env.NODE_ENV;
  } else {
    process.env.NODE_ENV = originalNodeEnv;
  }
});

const handleError = (error) => {
  const response = {
    statusCode: undefined,
    body: undefined,
    status(statusCode) {
      this.statusCode = statusCode;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };

  errorHandler(error, {}, response, () => {});

  return response;
};

describe("errorHandler", () => {
  it("maps generic errors to 500 and preserves the response contract", () => {
    const response = handleError(new Error("Database unavailable"));

    expect(response.statusCode).toBe(500);
    expect(response.body).toEqual({
      success: false,
      message: "Database unavailable",
    });
  });

  it("preserves explicit operational status and response details", () => {
    const response = handleError(new ApiError(403, "Forbidden", ["policy"]));

    expect(response.statusCode).toBe(403);
    expect(response.body).toEqual({
      success: false,
      message: "Forbidden",
      errors: ["policy"],
    });
  });

  it("maps malformed IDs to 400", () => {
    const error = new Error("Cast failed");
    error.name = "CastError";
    error.path = "_id";

    const response = handleError(error);

    expect(response.statusCode).toBe(400);
    expect(response.body).toEqual({
      success: false,
      message: "Resource not found. Invalid: _id",
    });
  });

  it("maps validation errors to 400", () => {
    const error = new Error("Validation failed");
    error.name = "ValidationError";
    error.errors = {
      name: { message: "Name is required" },
      amount: { message: "Amount is invalid" },
    };

    const response = handleError(error);

    expect(response.statusCode).toBe(400);
    expect(response.body).toEqual({
      success: false,
      message: "Name is required, Amount is invalid",
    });
  });

  it("maps duplicate-key errors to 400", () => {
    const error = new Error("Duplicate");
    error.code = 11000;
    error.keyValue = { email: "person@example.com" };

    const response = handleError(error);

    expect(response.statusCode).toBe(400);
    expect(response.body).toEqual({
      success: false,
      message: "Duplicate field value entered: email",
    });
  });

  it.each(["JsonWebTokenError", "TokenExpiredError"])(
    "maps %s to 401",
    (name) => {
      const error = new Error("JWT failure");
      error.name = name;

      const response = handleError(error);

      expect(response.statusCode).toBe(401);
      expect(response.body.success).toBe(false);
      expect(response.body.message).toMatch(/JSON Web Token/);
    }
  );
});
