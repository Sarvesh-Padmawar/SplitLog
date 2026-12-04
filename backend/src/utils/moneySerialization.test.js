import { describe, expect, it } from "vitest";
import { rupeesToPaise } from "../modules/expenses/expenseMoney.js";
import {
  serializeExpense,
  serializeMoneyPayload,
  serializeSettlement,
} from "./moneySerialization.js";

const expectNoPaiseKeys = (value) => {
  if (Array.isArray(value)) {
    value.forEach(expectNoPaiseKeys);
    return;
  }
  if (!value || typeof value !== "object" || value instanceof Date) return;

  Object.entries(value).forEach(([key, child]) => {
    expect(key).not.toMatch(/Paise$/);
    if (
      ["totalAmount", "amount", "splitAmount", "paidAmount", "remainingAmount"]
        .includes(key) &&
      typeof child === "number"
    ) {
      expect(() => rupeesToPaise(String(child))).not.toThrow();
    }
    expectNoPaiseKeys(child);
  });
};

describe("rupee API and socket serialization", () => {
  it("serializes expense and settlement documents without exposing paise fields", () => {
    const expense = serializeExpense({
      _id: "expense-id",
      totalPaise: 1234,
      currency: "INR",
      deletedAt: null,
      deletedBy: null,
      deleteReason: null,
      revisionCount: 1,
      splits: [
        { user: "payer-id", amountPaise: 500, status: "accepted" },
        { user: "friend-id", amountPaise: 734, status: "pending" },
      ],
    });
    const settlement = serializeSettlement({
      _id: "settlement-id",
      amountPaise: 734,
      currency: "INR",
      allocations: [{ expense: "expense-id", amountPaise: 734 }],
    });

    expect(expense.totalAmount).toBe(12.34);
    expect(expense.currency).toBeUndefined();
    expect(expense.deletedAt).toBeUndefined();
    expect(expense.deletedBy).toBeUndefined();
    expect(expense.deleteReason).toBeUndefined();
    expect(expense.revisionCount).toBeUndefined();
    expect(expense.splits.map(({ amount }) => amount)).toEqual([5, 7.34]);
    expect(settlement.amount).toBe(7.34);
    expect(settlement.currency).toBeUndefined();
    expect(settlement.allocations[0].amount).toBe(7.34);
    expectNoPaiseKeys({ expense, settlement });
  });

  it("serializes nested notification and socket payload references", () => {
    const notification = serializeMoneyPayload({
      type: "split_request_pending",
      expense: {
        totalPaise: 10000,
        splits: [{ amountPaise: 3334 }],
      },
      settlement: {
        amountPaise: 2500,
        allocations: [{ amountPaise: 2500 }],
      },
    });

    expect(notification.expense.totalAmount).toBe(100);
    expect(notification.expense.splits[0].amount).toBe(33.34);
    expect(notification.settlement.amount).toBe(25);
    expect(notification.settlement.allocations[0].amount).toBe(25);
    expectNoPaiseKeys(notification);
  });

  it("serializes revision snapshots with rupee values and no paise keys", () => {
    const revision = serializeMoneyPayload({
      action: "edited",
      before: {
        totalPaise: 10000,
        splits: [{ amountPaise: 3334 }],
      },
      after: {
        totalPaise: 10001,
        splits: [{ amountPaise: 3333 }],
      },
    });

    expect(revision.before).toEqual({
      totalAmount: 100,
      splits: [{ amount: 33.34 }],
    });
    expect(revision.after).toEqual({
      totalAmount: 100.01,
      splits: [{ amount: 33.33 }],
    });
    expectNoPaiseKeys(revision);
  });
});
