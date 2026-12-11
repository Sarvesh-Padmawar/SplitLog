import { describe, expect, it } from "vitest";
import { calculateAnalyticsBudget } from "./analytics.budget.js";

describe("analytics budget calculations", () => {
  const budget = 10000;

  it("returns null when no budget is configured", () => {
    expect(calculateAnalyticsBudget({
      monthlyBudgetPaise: null,
      spentPaise: 500,
      projectedSpendPaise: 900,
    })).toBeNull();
  });

  it("uses warning at 80%, over at 100%, and on-pace when projected spend exceeds budget", () => {
    expect(calculateAnalyticsBudget({
      monthlyBudgetPaise: budget,
      spentPaise: 8000,
      projectedSpendPaise: 9500,
    })).toEqual({
      amount: 100,
      spent: 80,
      remaining: 20,
      percentUsed: 80,
      status: "warning",
    });
    expect(calculateAnalyticsBudget({
      monthlyBudgetPaise: budget,
      spentPaise: 10000,
      projectedSpendPaise: 12000,
    }).status).toBe("over");
    expect(calculateAnalyticsBudget({
      monthlyBudgetPaise: budget,
      spentPaise: 5000,
      projectedSpendPaise: 10001,
    }).status).toBe("on-pace-to-exceed");
    expect(calculateAnalyticsBudget({
      monthlyBudgetPaise: budget,
      spentPaise: 7999,
      projectedSpendPaise: 10000,
    }).status).toBe("ok");
  });
});
