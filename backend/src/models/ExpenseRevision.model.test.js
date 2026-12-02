import { describe, expect, it } from "vitest";
import ExpenseRevision from "./ExpenseRevision.model.js";

describe("ExpenseRevision append-only model", () => {
  it("defines unique per-expense revision numbers and immutable snapshots", () => {
    expect(ExpenseRevision.schema.path("expenseId")).toBeDefined();
    expect(ExpenseRevision.schema.path("revisionNumber")).toBeDefined();
    expect(ExpenseRevision.schema.path("action").enumValues).toEqual([
      "created",
      "edited",
      "deleted",
    ]);
    expect(ExpenseRevision.schema.path("before")).toBeDefined();
    expect(ExpenseRevision.schema.path("after")).toBeDefined();
    expect(ExpenseRevision.schema.indexes()).toContainEqual([
      { expenseId: 1, revisionNumber: 1 },
      { unique: true },
    ]);
  });

  it.each(["updateOne", "updateMany", "findOneAndUpdate", "deleteOne", "deleteMany", "findOneAndDelete"])(
    "rejects %s operations",
    async (operation) => {
      const query = ExpenseRevision[operation]({}, {});
      await expect(
        new Promise((resolve, reject) => {
          ExpenseRevision.schema.s.hooks.execPre(operation, query, (error) =>
            error ? reject(error) : resolve(),
          );
        }),
      ).rejects.toThrow(/append-only/i);
    },
  );
});
