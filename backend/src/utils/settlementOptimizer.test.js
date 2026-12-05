import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import { ApiError } from "./ApiError.js";
import {
  applyTransfers,
  exactMinTransfers,
  greedyTransfers,
} from "./settlementOptimizer.js";

const PROPERTY_RUNS = 1200;
const PROPERTY_SEED = 20261205;
const ORACLE_RUNS = 1200;
const ORACLE_SEED = 20261206;

console.info(
  `[settlementOptimizer] property seed=${PROPERTY_SEED}, runs=${PROPERTY_RUNS}; oracle seed=${ORACLE_SEED}, runs=${ORACLE_RUNS}`,
);

const zeroSumBalancesArbitrary = (
  maxNonFinalValues,
  valueLimit = 100_000,
  minNonFinalValues = 0,
) =>
  fc
    .array(fc.integer({ min: -valueLimit, max: valueLimit }), {
      minLength: minNonFinalValues,
      maxLength: maxNonFinalValues,
    })
    .map((values) => {
      const lastBalance = -values.reduce((sum, value) => sum + value, 0);
      return [...values, lastBalance].map((balancePaise, index) => ({
        id: `member-${String(index).padStart(2, "0")}`,
        balancePaise,
      }));
    });

const bruteForceMaxZeroSumGroups = (balances) => {
  const nonZeroBalances = balances.filter(({ balancePaise }) => balancePaise);
  const count = nonZeroBalances.length;
  const fullMask = (1 << count) - 1;
  const memo = new Map([[0, 0]]);

  const maxGroups = (mask) => {
    if (memo.has(mask)) return memo.get(mask);

    const firstBit = mask & -mask;
    let best = 0;

    for (let group = mask; group; group = (group - 1) & mask) {
      if (!(group & firstBit)) continue;

      let groupSum = 0;
      for (let index = 0; index < count; index += 1) {
        if (group & (1 << index)) {
          groupSum += nonZeroBalances[index].balancePaise;
        }
      }

      if (groupSum === 0) {
        best = Math.max(best, 1 + maxGroups(mask ^ group));
      }
    }

    memo.set(mask, best);
    return best;
  };

  if (count === 0) return 0;
  return maxGroups(fullMask);
};

const transferKey = ({ from, to }) => `${from}->${to}`;
const sortedPlan = (transfers) =>
  transfers
    .map(({ from, to, amountPaise }) => ({ from, to, amountPaise }))
    .sort(
      (left, right) =>
        left.from.localeCompare(right.from) ||
        left.to.localeCompare(right.to) ||
        left.amountPaise - right.amountPaise,
    );

const expectBadRequest = (operation) => {
  let caughtError;
  try {
    operation();
  } catch (error) {
    caughtError = error;
  }
  expect(caughtError).toBeInstanceOf(ApiError);
  expect(caughtError.statusCode).toBe(400);
};

describe("settlement optimizer properties", () => {
  it(`1. both plans settle every balance (seed=${PROPERTY_SEED}, runs=${PROPERTY_RUNS})`, () => {
    fc.assert(
      fc.property(zeroSumBalancesArbitrary(11), (balances) => {
        for (const transfers of [
          greedyTransfers(balances),
          exactMinTransfers(balances),
        ]) {
          expect(
            applyTransfers(balances, transfers).every(
              ({ balancePaise }) => balancePaise === 0,
            ),
          ).toBe(true);
        }
      }),
      { seed: PROPERTY_SEED, numRuns: PROPERTY_RUNS },
    );
  });

  it(`2. greedy uses at most nonzero count minus one transfers (seed=${PROPERTY_SEED}, runs=${PROPERTY_RUNS})`, () => {
    fc.assert(
      fc.property(zeroSumBalancesArbitrary(11), (balances) => {
        const nonZeroCount = balances.filter(
          ({ balancePaise }) => balancePaise !== 0,
        ).length;
        expect(greedyTransfers(balances).length).toBeLessThanOrEqual(
          Math.max(0, nonZeroCount - 1),
        );
      }),
      { seed: PROPERTY_SEED, numRuns: PROPERTY_RUNS },
    );
  });

  it(`3. exact uses no more transfers than greedy (seed=${PROPERTY_SEED}, runs=${PROPERTY_RUNS})`, () => {
    fc.assert(
      fc.property(zeroSumBalancesArbitrary(11), (balances) => {
        expect(exactMinTransfers(balances).length).toBeLessThanOrEqual(
          greedyTransfers(balances).length,
        );
      }),
      { seed: PROPERTY_SEED, numRuns: PROPERTY_RUNS },
    );
  });

  it(`4. exact matches independent partition enumeration (seed=${ORACLE_SEED}, runs=${ORACLE_RUNS})`, () => {
    fc.assert(
      fc.property(
        zeroSumBalancesArbitrary(7, 20),
        (balances) => {
          const nonZeroCount = balances.filter(
            ({ balancePaise }) => balancePaise !== 0,
          ).length;
          const expectedTransfers =
            nonZeroCount - bruteForceMaxZeroSumGroups(balances);

          expect(exactMinTransfers(balances)).toHaveLength(expectedTransfers);
        },
      ),
      { seed: ORACLE_SEED, numRuns: ORACLE_RUNS },
    );
  });

  it(`5. transfers are valid and unique pairs (seed=${PROPERTY_SEED}, runs=${PROPERTY_RUNS})`, () => {
    fc.assert(
      fc.property(zeroSumBalancesArbitrary(11), (balances) => {
        for (const transfers of [
          greedyTransfers(balances),
          exactMinTransfers(balances),
        ]) {
          const pairs = transfers.map(transferKey);
          expect(
            transfers.every(
              ({ from, to, amountPaise }) =>
                from !== to &&
                Number.isSafeInteger(amountPaise) &&
                amountPaise > 0,
            ),
          ).toBe(true);
          expect(new Set(pairs).size).toBe(pairs.length);
        }
      }),
      { seed: PROPERTY_SEED, numRuns: PROPERTY_RUNS },
    );
  });

  it(`6. plans are deterministic across input order (seed=${PROPERTY_SEED}, runs=${PROPERTY_RUNS})`, () => {
    fc.assert(
      fc.property(zeroSumBalancesArbitrary(11), (balances) => {
        const reordered = [...balances].reverse();
        for (const optimizer of [greedyTransfers, exactMinTransfers]) {
          const first = optimizer(balances);
          expect(optimizer(balances)).toEqual(first);
          const reorderedPlan = optimizer(reordered);
          expect(reorderedPlan).toHaveLength(first.length);
          expect(sortedPlan(reorderedPlan)).toEqual(sortedPlan(first));
        }
      }),
      { seed: PROPERTY_SEED, numRuns: PROPERTY_RUNS },
    );
  });

  it("breaks equal-balance greedy ties by ID order", () => {
    expect(
      greedyTransfers([
        { id: "debtor-b", balancePaise: -5 },
        { id: "creditor-b", balancePaise: 5 },
        { id: "debtor-a", balancePaise: -5 },
        { id: "creditor-a", balancePaise: 5 },
      ]),
    ).toEqual([
      { from: "debtor-a", to: "creditor-a", amountPaise: 5 },
      { from: "debtor-b", to: "creditor-b", amountPaise: 5 },
    ]);
  });

  it("7. rejects invalid inputs and returns null above the exact limit", () => {
    expectBadRequest(() =>
      greedyTransfers([
        { id: "owed", balancePaise: 1 },
        { id: "owes", balancePaise: 0 },
      ]),
    );
    expectBadRequest(() =>
      greedyTransfers([
        { id: "same", balancePaise: 0 },
        { id: "same", balancePaise: 0 },
      ]),
    );
    expectBadRequest(() =>
      greedyTransfers([
        { id: "owed", balancePaise: 1.5 },
        { id: "owes", balancePaise: -1.5 },
      ]),
    );
    expectBadRequest(() =>
      greedyTransfers([
        { id: "owed", balancePaise: Number.MAX_SAFE_INTEGER + 1 },
        { id: "owes", balancePaise: 0 },
      ]),
    );

    const balances = [
      { id: "a", balancePaise: 1 },
      { id: "b", balancePaise: 1 },
      { id: "c", balancePaise: -2 },
    ];
    expect(exactMinTransfers(balances, { maxNonZero: 2 })).toBeNull();
  });

  it("completes a random n=20 exact optimization within two seconds", () => {
    const balances = fc.sample(zeroSumBalancesArbitrary(19, 100_000, 19), {
      numRuns: 1,
      seed: 20261207,
    })[0];
    expect(balances).toHaveLength(20);
    const startedAt = performance.now();
    const transfers = exactMinTransfers(balances);
    const elapsedMs = performance.now() - startedAt;

    console.info(
      `[settlementOptimizer] n=20 exact timing: ${elapsedMs.toFixed(2)} ms (seed=20261207)`,
    );
    expect(transfers).not.toBeNull();
    expect(elapsedMs).toBeLessThan(2000);
  });
});
