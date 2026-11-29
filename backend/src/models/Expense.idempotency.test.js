import { describe, expect, it } from "vitest";
import Expense from "./Expense.model.js";

describe("Expense client request idempotency index", () => {
  it("defines an optional clientRequestId and a partial unique payer/key index", () => {
    expect(Expense.schema.path("clientRequestId")).toBeDefined();

    const uniqueIndex = Expense.schema.indexes().find(
      ([keys, options]) =>
        keys.paidBy === 1 &&
        keys.clientRequestId === 1 &&
        options.unique === true,
    );

    expect(uniqueIndex?.[1].partialFilterExpression).toMatchObject({
      clientRequestId: { $exists: true },
    });
  });
});
