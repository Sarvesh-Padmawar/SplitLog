import { describe, expect, it } from "vitest";
import Expense from "./Expense.model.js";
import Settlement from "./Settlement.model.js";

describe("integer-paise persistence schemas", () => {
  it("stores expense and settlement money only as validated paise integers", () => {
    const expenseSplits = Expense.schema.path("splits").schema;
    const settlementAllocations = Settlement.schema.path("allocations").schema;

    expect(Expense.schema.path("totalPaise")).toBeDefined();
    expect(Expense.schema.path("totalAmount")).toBeUndefined();
    expect(expenseSplits.path("amountPaise")).toBeDefined();
    expect(expenseSplits.path("amount")).toBeUndefined();
    expect(Expense.schema.path("currency").defaultValue).toBe("INR");

    expect(Settlement.schema.path("amountPaise")).toBeDefined();
    expect(Settlement.schema.path("amount")).toBeUndefined();
    expect(settlementAllocations.path("amountPaise")).toBeDefined();
    expect(settlementAllocations.path("amount")).toBeUndefined();
    expect(Settlement.schema.path("currency").defaultValue).toBe("INR");

    const invalidExpense = new Expense({
      paidBy: "aaaaaaaaaaaaaaaaaaaaaaaa",
      totalPaise: 10.5,
      splits: [{
        user: "bbbbbbbbbbbbbbbbbbbbbbbb",
        amountPaise: 10.5,
      }],
    });
    const invalidSettlement = new Settlement({
      from: "aaaaaaaaaaaaaaaaaaaaaaaa",
      to: "bbbbbbbbbbbbbbbbbbbbbbbb",
      amountPaise: 10.5,
      allocations: [{
        expense: "cccccccccccccccccccccccc",
        amountPaise: 10.5,
      }],
    });

    expect(invalidExpense.validateSync()).toBeDefined();
    expect(invalidSettlement.validateSync()).toBeDefined();
  });
});
