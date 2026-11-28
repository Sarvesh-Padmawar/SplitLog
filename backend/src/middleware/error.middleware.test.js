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

  it("uses a plain error's status property when it is 404", () => {
    const error = new Error("Not found");
    error.status = 404;

    expect(handleError(error).statusCode).toBe(404);
  });

  it("uses a plain error's status property when it is 409", () => {
    const error = new Error("Conflict");
    error.status = 409;

    expect(handleError(error).statusCode).toBe(409);
  });

  it("uses a plain error's statusCode property when it is 403", () => {
    const error = new Error("Forbidden");
    error.statusCode = 403;

    expect(handleError(error).statusCode).toBe(403);
  });

  it("defaults a plain error without a status to 500", () => {
    const response = handleError(new Error("Unhandled failure"));

    expect(response.statusCode).toBe(500);
  });

  it.each([399, 600, 404.5, "404"])(
    "defaults invalid status %s to 500",
    (status) => {
      const error = new Error("Invalid status");
      error.status = status;

      expect(handleError(error).statusCode).toBe(500);
    }
  );

  it("hides 5xx error details in production", () => {
    const previousNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";

    try {
      const error = new Error("Database password leaked");
      error.status = 500;
      const response = handleError(error);

      expect(response.statusCode).toBe(500);
      expect(response.body).toEqual({
        success: false,
        message: "Internal Server Error",
      });
    } finally {
      if (previousNodeEnv === undefined) {
        delete process.env.NODE_ENV;
      } else {
        process.env.NODE_ENV = previousNodeEnv;
      }
    }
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
