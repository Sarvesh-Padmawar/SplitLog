import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import { ApiError } from "../../utils/ApiError.js";
import { allocate } from "./splitEngine.js";

const PROPERTY_RUNS = 1200;
const PROPERTY_SEED = 20261129;
const MAX_PAISE = Number.MAX_SAFE_INTEGER;

const participantIds = (count) =>
  Array.from({ length: count }, (_, index) => `user-${index}`);

const recordFor = (participants, values) =>
  Object.fromEntries(participants.map((userId, index) => [userId, values[index]]));

const composition = (total, cuts) => {
  const edges = [
    0,
    ...cuts.sort((left, right) => (left === right ? 0 : left < right ? -1 : 1)),
    total,
  ];
  return edges
    .slice(1)
    .map((edge, index) => Number(BigInt(edge) - BigInt(edges[index])));
};

const allocationCaseArbitrary = (strategy) =>
  fc.integer({ min: 1, max: 8 }).chain((count) =>
    fc.integer({ min: 1, max: MAX_PAISE }).chain((totalPaise) => {
      const participants = participantIds(count);

      if (strategy === "exact") {
        return fc
          .array(fc.integer({ min: 0, max: totalPaise }), {
            minLength: count - 1,
            maxLength: count - 1,
          })
          .map((cuts) => ({
            totalPaise,
            participants,
            strategy,
            inputs: recordFor(participants, composition(totalPaise, cuts)),
          }));
      }

      if (strategy === "percent") {
        return fc
          .array(fc.integer({ min: 0, max: 10000 }), {
            minLength: count - 1,
            maxLength: count - 1,
          })
          .map((cuts) => ({
            totalPaise,
            participants,
            strategy,
            inputs: recordFor(participants, composition(10000, cuts)),
          }));
      }

      return fc
        .array(fc.integer({ min: 1, max: MAX_PAISE }), {
          minLength: count,
          maxLength: count,
        })
        .map((weights) => ({
          totalPaise,
          participants,
          strategy: "shares",
          inputs: recordFor(participants, weights),
        }));
    }),
  );

const allValidAllocationCases = fc.oneof(
  allocationCaseArbitrary("exact"),
  allocationCaseArbitrary("percent"),
  allocationCaseArbitrary("shares"),
);

const expectConservesTotal = (config) => {
  const result = allocate(config);
  expect(result).toHaveLength(config.participants.length);
  expect(
    result.every(
      ({ amountPaise }) =>
        Number.isSafeInteger(amountPaise) && amountPaise >= 0,
    ),
  ).toBe(true);
  expect(
    result.reduce((amount, split) => amount + BigInt(split.amountPaise), 0n),
  ).toBe(BigInt(config.totalPaise));
};

const captureError = (input) => {
  try {
    allocate(input);
  } catch (error) {
    return error;
  }
  return null;
};

const invalidConfigs = [
  ["null request", null],
  ["zero total", { totalPaise: 0, participants: ["a"], strategy: "equal" }],
  ["negative total", { totalPaise: -1, participants: ["a"], strategy: "equal" }],
  [
    "unsafe total",
    {
      totalPaise: Number.MAX_SAFE_INTEGER + 1,
      participants: ["a"],
      strategy: "equal",
    },
  ],
  ["empty participants", { totalPaise: 1, participants: [], strategy: "equal" }],
  [
    "duplicate participants",
    { totalPaise: 1, participants: ["a", "a"], strategy: "equal" },
  ],
  [
    "invalid participant ID",
    { totalPaise: 1, participants: [""], strategy: "equal" },
  ],
  [
    "unknown strategy",
    { totalPaise: 1, participants: ["a"], strategy: "ratio" },
  ],
  [
    "missing exact inputs",
    { totalPaise: 1, participants: ["a"], strategy: "exact" },
  ],
  [
    "exact amount mismatch",
    {
      totalPaise: 2,
      participants: ["a"],
      strategy: "exact",
      inputs: { a: 1 },
    },
  ],
  [
    "unsafe exact amount",
    {
      totalPaise: 1,
      participants: ["a"],
      strategy: "exact",
      inputs: { a: Number.MAX_SAFE_INTEGER + 1 },
    },
  ],
  [
    "percent mismatch",
    {
      totalPaise: 1,
      participants: ["a"],
      strategy: "percent",
      inputs: { a: 9999 },
    },
  ],
  [
    "negative percentage",
    {
      totalPaise: 1,
      participants: ["a"],
      strategy: "percent",
      inputs: { a: -1 },
    },
  ],
  [
    "zero share weight",
    {
      totalPaise: 1,
      participants: ["a"],
      strategy: "shares",
      inputs: { a: 0 },
    },
  ],
  [
    "extra input key",
    {
      totalPaise: 1,
      participants: ["a"],
      strategy: "shares",
      inputs: { a: 1, b: 2 },
    },
  ],
];

describe("split allocation engine", () => {
  it.each(["equal", "exact", "percent", "shares"])(
    "%s allocations are non-negative safe integers summing exactly to the total",
    (strategy) => {
      if (strategy === "equal") {
        fc.assert(
          fc.property(
            fc.integer({ min: 1, max: MAX_PAISE }),
            fc.integer({ min: 1, max: 8 }),
            (totalPaise, count) =>
              expectConservesTotal({
                totalPaise,
                participants: participantIds(count),
                strategy,
              }),
          ),
          { numRuns: PROPERTY_RUNS, seed: PROPERTY_SEED },
        );
        return;
      }

      fc.assert(
        fc.property(allocationCaseArbitrary(strategy), expectConservesTotal),
        { numRuns: PROPERTY_RUNS, seed: PROPERTY_SEED },
      );
    },
  );

  it("equal allocation differs by at most one paise for every participant pair", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: MAX_PAISE }),
        fc.integer({ min: 1, max: 8 }),
        (totalPaise, count) => {
          const allocations = allocate({
            totalPaise,
            participants: participantIds(count),
            strategy: "equal",
          }).map(({ amountPaise }) => amountPaise);

          for (const left of allocations) {
            for (const right of allocations) {
              const difference = BigInt(left) - BigInt(right);
              expect(difference < 0n ? -difference : difference).toBeLessThanOrEqual(
                1n,
              );
            }
          }
        },
      ),
      { numRuns: PROPERTY_RUNS, seed: PROPERTY_SEED },
    );
  });

  it("percent allocations stay within one paise of their exact proportions", () => {
    fc.assert(
      fc.property(allocationCaseArbitrary("percent"), (config) => {
        const allocations = allocate(config);

        for (const { userId, amountPaise } of allocations) {
          const numerator =
            BigInt(amountPaise) * 10000n -
            BigInt(config.totalPaise) * BigInt(config.inputs[userId]);
          expect(numerator < 0n ? -numerator : numerator).toBeLessThanOrEqual(
            10000n,
          );
        }
      }),
      { numRuns: PROPERTY_RUNS, seed: PROPERTY_SEED },
    );
  });

  it("share allocations stay within one paise of their exact proportions", () => {
    fc.assert(
      fc.property(allocationCaseArbitrary("shares"), (config) => {
        const allocations = allocate(config);
        const totalWeight = config.participants.reduce(
          (sum, userId) => sum + BigInt(config.inputs[userId]),
          0n,
        );

        for (const { userId, amountPaise } of allocations) {
          const numerator =
            BigInt(amountPaise) * totalWeight -
            BigInt(config.totalPaise) * BigInt(config.inputs[userId]);
          expect(numerator < 0n ? -numerator : numerator).toBeLessThanOrEqual(
            totalWeight,
          );
        }
      }),
      { numRuns: PROPERTY_RUNS, seed: PROPERTY_SEED },
    );
  });

  it("is deterministic and independent of inputs object key order", () => {
    fc.assert(
      fc.property(allValidAllocationCases, (config) => {
        const first = allocate(config);
        const second = allocate(config);
        const reversedInputs = Object.fromEntries(
          Object.entries(config.inputs).reverse(),
        );

        expect(second).toEqual(first);
        expect(allocate({ ...config, inputs: reversedInputs })).toEqual(first);
      }),
      { numRuns: PROPERTY_RUNS, seed: PROPERTY_SEED },
    );
  });

  it("breaks equal remainders by participant order", () => {
    expect(
      allocate({
        totalPaise: 10000,
        participants: ["first", "second", "third"],
        strategy: "equal",
      }),
    ).toEqual([
      { userId: "first", amountPaise: 3334 },
      { userId: "second", amountPaise: 3333 },
      { userId: "third", amountPaise: 3333 },
    ]);

    expect(
      allocate({
        totalPaise: 1,
        participants: ["first", "second", "third"],
        strategy: "equal",
      }).map(({ amountPaise }) => amountPaise),
    ).toEqual([1, 0, 0]);
  });

  it("allocates a one-participant and a near-maximum total safely", () => {
    expect(
      allocate({
        totalPaise: 1,
        participants: ["only"],
        strategy: "equal",
      }),
    ).toEqual([{ userId: "only", amountPaise: 1 }]);

    expect(
      allocate({
        totalPaise: MAX_PAISE,
        participants: ["first", "second"],
        strategy: "equal",
      }),
    ).toEqual([
      { userId: "first", amountPaise: 4503599627370496 },
      { userId: "second", amountPaise: 4503599627370495 },
    ]);
  });

  it.each(invalidConfigs)("rejects %s with ApiError status 400", (_, input) => {
    const error = captureError(input);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.statusCode).toBe(400);
    expect(error.message.length).toBeGreaterThan(0);
  });

  it("rejects arbitrary invalid totals with ApiError status 400", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(
          0,
          -1,
          1.5,
          Number.NaN,
          Number.POSITIVE_INFINITY,
          MAX_PAISE + 1,
        ),
        (totalPaise) => {
          const error = captureError({
            totalPaise,
            participants: ["user"],
            strategy: "equal",
          });
          expect(error).toBeInstanceOf(ApiError);
          expect(error.statusCode).toBe(400);
        },
      ),
      { numRuns: 100, seed: PROPERTY_SEED },
    );
  });
});
