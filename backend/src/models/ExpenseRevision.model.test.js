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

  it.each([
    "updateOne",
    "updateMany",
    "findOneAndUpdate",
    "deleteOne",
    "deleteMany",
    "findOneAndDelete",
  ])("rejects %s operations", async (operation) => {
    const query = ExpenseRevision[operation]({}, {});
    await expect(
      ExpenseRevision.schema.s.hooks.execPre(operation, query, []),
    ).rejects.toThrow(/append-only/i);
  });

  it("rejects updates through document save and direct deletion hooks", async () => {
    const revision = new ExpenseRevision();
    revision.isNew = false;
    await expect(
      ExpenseRevision.schema.s.hooks.execPre("save", revision, []),
    ).rejects.toThrow(/append-only/i);
    await expect(
      ExpenseRevision.schema.s.hooks.execPre("deleteOne", revision, []),
    ).rejects.toThrow(/append-only/i);
    await expect(
      ExpenseRevision.schema.s.hooks.execPre("remove", revision, []),
    ).rejects.toThrow(/append-only/i);
  });
});
