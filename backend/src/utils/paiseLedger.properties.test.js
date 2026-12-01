import { describe, expect, it, vi } from "vitest";
import fc from "fast-check";
import { rupeesToPaise } from "../modules/expenses/expenseMoney.js";
import {
  allocateSettlementsFIFO,
  calculateFriendBalance,
} from "./balanceUtils.js";

const ids = {
  alice: "aaaaaaaaaaaaaaaaaaaaaaaa",
  bob: "bbbbbbbbbbbbbbbbbbbbbbbb",
  cara: "cccccccccccccccccccccccc",
};

const signedRupeesToPaise = (amount) =>
  amount < 0
    ? -rupeesToPaise(String(-amount))
    : rupeesToPaise(String(amount));

const makeExpense = (id, paidBy, other, amountPaise) => ({
  _id: id,
  paidBy,
  totalPaise: amountPaise,
  splits: [
    { user: paidBy, amountPaise: 0, status: "accepted" },
    { user: other, amountPaise, status: "accepted" },
  ],
});

const makeSettlement = (id, from, to, expenseId, amountPaise) => ({
  _id: id,
  from,
  to,
  status: "accepted",
  amountPaise,
  expenses: [expenseId],
  allocations: [{ expense: expenseId, amountPaise }],
});

describe("integer-paise friend ledger properties", () => {
  it("calculates exact opposite balances for either payment direction", () => {
    fc.assert(
      fc.property(
        fc.boolean(),
        fc.integer({ min: 1, max: 1_000_000 }),
        (alicePaid, amountPaise) => {
          const payer = alicePaid ? ids.alice : ids.bob;
          const other = alicePaid ? ids.bob : ids.alice;
          const expense = makeExpense(
            "111111111111111111111111",
            payer,
            other,
            amountPaise,
          );
          const aliceToBob = calculateFriendBalance(
            ids.alice,
            ids.bob,
            [expense],
            [],
          );
          const bobToAlice = calculateFriendBalance(
            ids.bob,
            ids.alice,
            [expense],
            [],
          );
          const expected = alicePaid ? amountPaise : -amountPaise;

          expect(signedRupeesToPaise(aliceToBob.netBalance)).toBe(expected);
          expect(signedRupeesToPaise(aliceToBob.netBalance)).toBe(
            -signedRupeesToPaise(bobToAlice.netBalance),
          );
        },
      ),
      { seed: 20260521, numRuns: 1000 },
    );
  });

  it("never increases the debtor's outstanding balance after an accepted settlement", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 1_000_000 }).chain((debtPaise) =>
          fc.integer({ min: 1, max: debtPaise }).map((settledPaise) => ({
            debtPaise,
            settledPaise,
          })),
        ),
        ({ debtPaise, settledPaise }) => {
          const expense = makeExpense(
            "111111111111111111111111",
            ids.bob,
            ids.alice,
            debtPaise,
          );
          const before = calculateFriendBalance(
            ids.alice,
            ids.bob,
            [expense],
            [],
          );
          const after = calculateFriendBalance(
            ids.alice,
            ids.bob,
            [expense],
            [
              makeSettlement(
                "aaaaaaaaaaaaaaaaaaaaaaa1",
                ids.alice,
                ids.bob,
                expense._id,
                settledPaise,
              ),
            ],
          );

          const beforePaise = rupeesToPaise(String(before.youOwe));
          const afterPaise = rupeesToPaise(String(after.youOwe));
          expect(afterPaise).toBeLessThanOrEqual(beforePaise);
          expect(afterPaise).toBe(debtPaise - settledPaise);
        },
      ),
      { seed: 20260522, numRuns: 1000 },
    );
  });

  it("keeps FIFO paid and remaining amounts non-negative and exactly equal to each split", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 1_000_000 }).chain((debtPaise) =>
          fc.integer({ min: 1, max: debtPaise }).map((settledPaise) => ({
            debtPaise,
            settledPaise,
          })),
        ),
        ({ debtPaise, settledPaise }) => {
          const expense = makeExpense(
            "111111111111111111111111",
            ids.alice,
            ids.bob,
            debtPaise,
          );
          const allocations = allocateSettlementsFIFO(
            ids.alice,
            ids.bob,
            [expense],
            [
              makeSettlement(
                "aaaaaaaaaaaaaaaaaaaaaaa1",
                ids.bob,
                ids.alice,
                expense._id,
                settledPaise,
              ),
            ],
          );
          const allocation = allocations[expense._id];
          const paidPaise = rupeesToPaise(String(allocation.paidAmount));
          const remainingPaise = rupeesToPaise(
            String(allocation.remainingAmount),
          );

          expect(paidPaise).toBeGreaterThanOrEqual(0);
          expect(remainingPaise).toBeGreaterThanOrEqual(0);
          expect(paidPaise).toBeLessThanOrEqual(debtPaise);
          expect(paidPaise + remainingPaise).toBe(debtPaise);
        },
      ),
      { seed: 20260523, numRuns: 1000 },
    );
  });
});
