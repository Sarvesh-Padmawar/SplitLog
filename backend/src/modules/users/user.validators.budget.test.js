import { describe, expect, it } from "vitest";
import { validateUpdateProfileInput } from "./user.validators.js";

describe("monthly budget profile validation", () => {
  it("accepts a positive rupee budget and a null clear value", () => {
    expect(
      validateUpdateProfileInput({ name: "Budget Owner", monthlyBudget: "1250.50" }),
    ).toMatchObject({
      error: null,
      value: { name: "Budget Owner", monthlyBudget: "1250.50" },
    });
    expect(
      validateUpdateProfileInput({ name: "Budget Owner", monthlyBudget: null }),
    ).toMatchObject({
      error: null,
      value: { name: "Budget Owner", monthlyBudget: null },
    });
    expect(
      validateUpdateProfileInput({ name: "Budget Owner", monthlyBudget: 12.5 }),
    ).toMatchObject({
      error: null,
      value: { name: "Budget Owner", monthlyBudget: 12.5 },
    });
  });

  it.each([0, "0", -1, "-10", "0.00", "12.345", "NaN", "1e3", "", true])(
    "rejects an invalid monthly budget: %s",
    (monthlyBudget) => {
      expect(
        validateUpdateProfileInput({ name: "Budget Owner", monthlyBudget }).error,
      ).toBeTruthy();
    },
  );
});
