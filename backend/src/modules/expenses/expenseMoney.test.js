import { describe, expect, it } from "vitest";
import { ApiError } from "../../utils/ApiError.js";
import { paiseToRupees, rupeesToPaise } from "./expenseMoney.js";

describe("expense rupee/paise boundary", () => {
  it("converts exact rupee values to integer paise and back", () => {
    expect(rupeesToPaise("12.34")).toBe(1234);
    expect(rupeesToPaise(12.5)).toBe(1250);
    expect(paiseToRupees(1234)).toBe(12.34);
  });

  it.each(["1.001", 1.005, "-1", "1e3", "", null])(
    "rejects invalid rupee value %j",
    (value) => {
      expect(() => rupeesToPaise(value)).toThrow(ApiError);
    },
  );

  it("rejects paise values that cannot safely round-trip through rupee Numbers", () => {
    expect(() => paiseToRupees(Number.MAX_SAFE_INTEGER)).toThrow(ApiError);
  });
});
