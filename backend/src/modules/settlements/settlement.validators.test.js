import { describe, expect, it } from "vitest";
import { validateCreateSettlementInput } from "./settlement.validators.js";

const validInput = {
  friendId: "bbbbbbbbbbbbbbbbbbbbbbbb",
  amount: 1.25,
};

describe("validateCreateSettlementInput", () => {
  it("accepts an exact partial amount and optional settlement metadata", () => {
    expect(
      validateCreateSettlementInput({
        ...validInput,
        clientRequestId: "client-request-1",
        method: "upi",
        reference: "payment-123",
      }),
    ).toMatchObject({
      error: null,
      value: {
        amount: 1.25,
        clientRequestId: "client-request-1",
        method: "upi",
        reference: "payment-123",
      },
    });
  });

  it.each([0, -0.01, 1.001])(
    "rejects a non-positive or sub-paise amount (%s)",
    (amount) => {
      expect(
        validateCreateSettlementInput({ ...validInput, amount }).error,
      ).toBeTruthy();
    },
  );

  it("validates the optional method and reference length", () => {
    expect(
      validateCreateSettlementInput({ ...validInput, method: "cash" }).error,
    ).toBeTruthy();
    expect(
      validateCreateSettlementInput({
        ...validInput,
        reference: "x".repeat(101),
      }).error,
    ).toBeTruthy();
  });
});
