import { describe, expect, it } from "vitest";
import {
  MAX_ANALYTICS_EXPORT_ROWS,
  serializeAnalyticsCsv,
} from "./analytics.csv.js";

const row = {
  date: "2026-03-01",
  description: "Lunch, shared",
  category: "food",
  group: 'Team "A"',
  myShare: 12.5,
  paidByMe: "yes",
  totalAmount: 25,
};

describe("analytics CSV serialization", () => {
  it("includes a UTF-8 BOM, exact columns, and RFC-compatible quoted cells", () => {
    const csv = serializeAnalyticsCsv([row]);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain('"date","description","category","group","my share","paid by me","total amount"');
    expect(csv).toContain('"Lunch, shared"');
    expect(csv).toContain('"Team ""A"""');
    expect(csv).toContain('"12.50"');
    expect(csv).toContain('"25.00"');
    expect(csv).not.toContain("Paise");
  });

  it.each(["=SUM(A1:A2)", "+cmd", "-2+3", "@SUM(1,2)", "\tformula", "\rformula"])(
    "prefixes formula-leading content with a single quote: %o",
    (value) => {
      const csv = serializeAnalyticsCsv([{ ...row, description: value }]);
      expect(csv).toContain(`"'${value}"`);
    },
  );

  it("rejects exports over 10,000 rows", () => {
    const tooManyRows = Array.from({ length: MAX_ANALYTICS_EXPORT_ROWS + 1 }, () => row);
    expect(() => serializeAnalyticsCsv(tooManyRows)).toThrow(/10,000/);
  });
});
