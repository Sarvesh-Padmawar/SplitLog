import { describe, expect, it } from "vitest";
import { parseAnalyticsQuery } from "./analytics.validators.js";

describe("analytics query validation", () => {
  it("defaults the timezone and current-month date range", () => {
    const query = parseAnalyticsQuery({});

    expect(query.tz).toBe("Asia/Kolkata");
    expect(query.from).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(query.to).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(query.granularity).toBe("auto");
  });

  it("uses the current calendar month in the selected timezone", () => {
    expect(
      parseAnalyticsQuery({}, new Date("2026-03-31T18:35:00.000Z")),
    ).toMatchObject({
      from: "2026-04-01",
      to: "2026-04-30",
      tz: "Asia/Kolkata",
    });
  });

  it.each([
    [{ from: "2026-02-30", to: "2026-03-01" }],
    [{ from: "2026-04-02", to: "2026-04-01" }],
    [{ from: "2024-01-01", to: "2026-02-01" }],
    [{ tz: "Mars/Olympus" }],
    [{ groupId: "not-an-object-id" }],
    [{ friendId: "not-an-object-id" }],
    [{ category: "uncategorized" }],
    [{ granularity: "hour" }],
  ])("rejects invalid query parameters: %o", (query) => {
    expect(() => parseAnalyticsQuery(query)).toThrow();
  });

  it("accepts valid explicit dates, timezone, ids, and granularity", () => {
    const parsed = parseAnalyticsQuery({
      from: "2026-03-01",
      to: "2026-03-31",
      tz: "America/New_York",
      groupId: "64a000000000000000000001",
      friendId: "64a000000000000000000002",
      category: "food",
      granularity: "week",
    });

    expect(parsed).toMatchObject({
      from: "2026-03-01",
      to: "2026-03-31",
      tz: "America/New_York",
      groupId: "64a000000000000000000001",
      friendId: "64a000000000000000000002",
      category: "food",
      granularity: "week",
    });
  });
});
