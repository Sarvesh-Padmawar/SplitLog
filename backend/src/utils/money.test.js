import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import {
  MAX_PAISE,
  add,
  formatRupees,
  parseRupees,
  subtract,
  sum,
} from "./money.js";

const PROPERTY_RUNS = 2500;
const PROPERTY_SEED = 20261129;

describe("money utilities", () => {
  it.each([
    ["12", 1200],
    ["12.5", 1250],
    ["12.50", 1250],
    ["0", 0],
    ["0.01", 1],
    ["90071992547409.91", MAX_PAISE],
  ])("parses %s to paise", (rupees, expected) => {
    expect(parseRupees(rupees)).toBe(expected);
  });

  it.each([
    "",
    " ",
    "-1",
    "+1",
    "1e3",
    "NaN",
    "1.234",
    "1.",
    ".50",
    "90071992547409.92",
    12,
    null,
    undefined,
  ])("rejects invalid rupee input %j", (rupees) => {
    expect(() => parseRupees(rupees)).toThrow();
  });

  it("round-trips every non-negative safe-integer paise amount", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: MAX_PAISE }),
        (paise) => {
          const formatted = formatRupees(paise);
          expect(formatted).toMatch(/^\d+\.\d{2}$/);
          expect(parseRupees(formatted)).toBe(paise);
        },
      ),
      { numRuns: PROPERTY_RUNS, seed: PROPERTY_SEED },
    );
  });

  it("formats signed safe-integer paise without floating-point rounding", () => {
    expect(formatRupees(0)).toBe("0.00");
    expect(formatRupees(1250)).toBe("12.50");
    expect(formatRupees(-1)).toBe("-0.01");
    expect(formatRupees(MAX_PAISE)).toBe("90071992547409.91");
    expect(() => formatRupees(MAX_PAISE + 1)).toThrow();
  });

  it("adds, subtracts, and sums safe-integer paise with overflow checks", () => {
    expect(add(100, 25)).toBe(125);
    expect(subtract(100, 125)).toBe(-25);
    expect(sum([100, 25, -5])).toBe(120);
    expect(sum([])).toBe(0);
    expect(() => add(MAX_PAISE, 1)).toThrow();
    expect(() => subtract(-MAX_PAISE, 1)).toThrow();
    expect(() => sum([MAX_PAISE, 1])).toThrow();
    expect(() => sum([1.5])).toThrow();
  });
});
