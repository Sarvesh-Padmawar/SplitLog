import { ApiError } from "../../utils/ApiError.js";
import { MAX_PAISE } from "../../utils/money.js";

const BASIS_POINTS = 10000n;

const invalid = (message) => {
  throw new ApiError(400, message);
};

const isRecord = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const validateParticipants = (participants) => {
  if (!Array.isArray(participants) || participants.length === 0) {
    invalid("Participants must be a non-empty array of user IDs.");
  }

  const seen = new Set();
  for (const userId of participants) {
    if (typeof userId !== "string" || userId.trim().length === 0) {
      invalid("Each participant must have a non-empty string user ID.");
    }
    if (seen.has(userId)) {
      invalid(`Duplicate participant: ${userId}`);
    }
    seen.add(userId);
  }
};

const validateInputs = (inputs, participants, strategy, allowZero) => {
  if (!isRecord(inputs)) {
    invalid(`Inputs for the ${strategy} strategy must be an object keyed by user ID.`);
  }

  const keys = Reflect.ownKeys(inputs);
  const participantSet = new Set(participants);
  if (
    keys.length !== participants.length ||
    keys.some((key) => typeof key !== "string" || !participantSet.has(key))
  ) {
    invalid("Inputs must provide exactly one value for each participant.");
  }

  return participants.map((userId) => {
    const value = inputs[userId];
    if (
      !Number.isSafeInteger(value) ||
      (allowZero ? value < 0 : value <= 0)
    ) {
      const minimum = allowZero ? "non-negative" : "positive";
      invalid(`Each ${strategy} input must be a ${minimum} safe integer.`);
    }
    return BigInt(value);
  });
};

const allocateByLargestRemainder = (
  totalPaise,
  participants,
  weights,
  denominator,
) => {
  const total = BigInt(totalPaise);
  const rows = participants.map((userId, index) => {
    const numerator = total * weights[index];
    return {
      userId,
      index,
      amount: numerator / denominator,
      remainder: numerator % denominator,
    };
  });

  let remaining = total - rows.reduce((allocated, row) => allocated + row.amount, 0n);
  const remainderOrder = [...rows].sort((left, right) => {
    if (left.remainder === right.remainder) {
      if (left.index === right.index) {
        return 0;
      }
      return left.index < right.index ? -1 : 1;
    }
    return left.remainder > right.remainder ? -1 : 1;
  });

  for (const row of remainderOrder) {
    if (remaining === 0n) {
      break;
    }
    row.amount += 1n;
    remaining -= 1n;
  }

  return rows.map(({ userId, amount }) => ({
    userId,
    amountPaise: Number(amount),
  }));
};

/**
 * Allocates paise using largest remainder. Equal remainders are resolved by
 * the original participant order. Explicit inputs are keyed by user ID.
 *
 * @param {{
 *   totalPaise: number,
 *   participants: string[],
 *   strategy: "equal" | "exact" | "percent" | "shares",
 *   inputs?: Record<string, number>
 * }} request
 * @returns {{ userId: string, amountPaise: number }[]}
 */
export const allocate = (request) => {
  if (!isRecord(request)) {
    invalid("Allocation request must be an object.");
  }

  const { totalPaise, participants, strategy, inputs } = request;
  if (
    !Number.isSafeInteger(totalPaise) ||
    totalPaise <= 0 ||
    totalPaise > MAX_PAISE
  ) {
    invalid("totalPaise must be a positive safe integer.");
  }

  validateParticipants(participants);

  if (strategy === "equal") {
    const weights = participants.map(() => 1n);
    return allocateByLargestRemainder(
      totalPaise,
      participants,
      weights,
      BigInt(participants.length),
    );
  }

  if (strategy === "exact") {
    const amounts = validateInputs(inputs, participants, strategy, true);
    const inputTotal = amounts.reduce((total, amount) => total + amount, 0n);
    if (inputTotal !== BigInt(totalPaise)) {
      invalid("Exact split amounts must sum to totalPaise.");
    }
    return participants.map((userId, index) => ({
      userId,
      amountPaise: Number(amounts[index]),
    }));
  }

  if (strategy === "percent") {
    const basisPoints = validateInputs(inputs, participants, strategy, true);
    const basisPointTotal = basisPoints.reduce(
      (total, amount) => total + amount,
      0n,
    );
    if (basisPointTotal !== BASIS_POINTS) {
      invalid("Percent inputs must total exactly 10000 basis points.");
    }
    return allocateByLargestRemainder(
      totalPaise,
      participants,
      basisPoints,
      BASIS_POINTS,
    );
  }

  if (strategy === "shares") {
    const weights = validateInputs(inputs, participants, strategy, false);
    const totalWeight = weights.reduce((total, weight) => total + weight, 0n);
    return allocateByLargestRemainder(
      totalPaise,
      participants,
      weights,
      totalWeight,
    );
  }

  invalid("Strategy must be equal, exact, percent, or shares.");
};
