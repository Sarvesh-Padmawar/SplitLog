import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  activeExpenseFilter,
  createExpenseSnapshot,
  replayExpenseRevisions,
} from "./expenseRevisions.js";

describe("expense revision snapshots", () => {
  it("creates a paise snapshot without leaking Mongoose identity fields", () => {
    const snapshot = createExpenseSnapshot({
      _id: "expense-id",
      totalPaise: 1234,
      currency: "INR",
      paidBy: "payer-id",
      group: null,
      category: "food",
      description: "Lunch",
      date: new Date("2026-01-02T03:04:05.000Z"),
      splits: [
        { user: "payer-id", amountPaise: 500, status: "accepted" },
        { user: "friend-id", amountPaise: 734, status: "pending" },
      ],
    });

    expect(snapshot).toEqual({
      totalPaise: 1234,
      currency: "INR",
      paidBy: "payer-id",
      group: null,
      category: "food",
      description: "Lunch",
      date: new Date("2026-01-02T03:04:05.000Z"),
      splits: [
        { user: "payer-id", amountPaise: 500, status: "accepted" },
        { user: "friend-id", amountPaise: 734, status: "pending" },
      ],
    });
  });

  it("replays create, edit and delete snapshots to the current state", () => {
    const created = {
      totalPaise: 10000,
      description: "Dinner",
      splits: [{ user: "friend", amountPaise: 10000, status: "pending" }],
    };
    const edited = {
      ...created,
      totalPaise: 12000,
      splits: [{ user: "friend", amountPaise: 12000, status: "pending" }],
    };

    expect(
      replayExpenseRevisions([
        { action: "created", before: null, after: created },
        { action: "edited", before: created, after: edited },
      ]),
    ).toEqual(edited);
    expect(
      replayExpenseRevisions([
        { action: "created", before: null, after: created },
        { action: "edited", before: created, after: edited },
        { action: "deleted", before: edited, after: null },
      ]),
    ).toBeNull();
  });

  it("uses only active expenses in the shared query filter", () => {
    expect(activeExpenseFilter({ paidBy: "payer" })).toEqual({
      paidBy: "payer",
      deletedAt: null,
    });
  });

  it("replays any generated sequence of valid revisions exactly", () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 1, max: 1_000_000 }), {
          minLength: 1,
          maxLength: 100,
        }),
        (amounts) => {
          const revisions = [];
          let current = null;
          for (const [index, totalPaise] of amounts.entries()) {
            const next = {
              totalPaise,
              description: `revision-${index + 1}`,
              splits: [{ user: "payer", amountPaise: totalPaise, status: "accepted" }],
            };
            revisions.push({
              action: current ? "edited" : "created",
              before: current,
              after: next,
            });
            current = next;
          }
          expect(replayExpenseRevisions(revisions)).toEqual(current);
        },
      ),
      { seed: 20261202, numRuns: 1000 },
    );
  });
});
