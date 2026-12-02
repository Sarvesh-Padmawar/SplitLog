import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  activeExpenseFilter,
  createExpenseSnapshot,
  incrementExpenseRevision,
  replayExpenseRevisions,
} from "./expenseRevisions.js";
import { calculateFriendBalance } from "./balanceUtils.js";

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
      location: undefined,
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

  it("allocates distinct contiguous revision numbers through atomic increments", async () => {
    let revisionCount = 0;
    const Expense = {
      findOneAndUpdate: async (filter, update) => {
        expect(filter).toEqual({ _id: "expense", deletedAt: null });
        expect(update.$inc).toEqual({ revisionCount: 1 });
        revisionCount += update.$inc.revisionCount;
        return { revisionCount };
      },
    };

    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        incrementExpenseRevision({
          Expense,
          expenseId: "expense",
          session: {},
        }),
      ),
    );

    expect(results.map(({ revisionCount: count }) => count).sort()).toEqual(
      [1, 2, 3, 4, 5, 6, 7, 8],
    );
  });

  it("replays random create/edit/delete sequences to the current state", () => {
    fc.assert(
      fc.property(
        fc.record({
          amounts: fc.array(fc.integer({ min: 1, max: 1_000_000 }), {
            minLength: 1,
            maxLength: 100,
          }),
          deleted: fc.boolean(),
        }),
        ({ amounts, deleted }) => {
          const revisions = [];
          let current = null;
          for (const [index, totalPaise] of amounts.entries()) {
            const next = {
              totalPaise,
              paidBy: "payer",
              description: `revision-${index + 1}`,
              splits: [
                { user: "payer", amountPaise: 0, status: "accepted" },
                { user: "friend", amountPaise: totalPaise, status: "accepted" },
              ],
            };
            revisions.push({
              action: current ? "edited" : "created",
              before: current,
              after: next,
            });
            current = next;
          }
          if (deleted) {
            revisions.push({
              action: "deleted",
              before: current,
              after: null,
            });
            current = null;
          }
          expect(replayExpenseRevisions(revisions)).toEqual(current);
          const replayed = replayExpenseRevisions(revisions);
          const currentBalance = calculateFriendBalance(
            "payer",
            "friend",
            current ? [current] : [],
            [],
          );
          const replayedBalance = calculateFriendBalance(
            "payer",
            "friend",
            replayed ? [replayed] : [],
            [],
          );
          expect(replayedBalance).toEqual(currentBalance);
        },
      ),
      { seed: 20261202, numRuns: 1000 },
    );
  });
});
