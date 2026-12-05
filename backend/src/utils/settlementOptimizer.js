import { ApiError } from "./ApiError.js";

const compareIds = (left, right) => {
  const leftKey = `${typeof left}:${String(left)}`;
  const rightKey = `${typeof right}:${String(right)}`;
  if (leftKey < rightKey) return -1;
  if (leftKey > rightKey) return 1;
  return 0;
};

const normalizeBalances = (balances) => {
  if (!Array.isArray(balances)) {
    throw new ApiError(400, "Balances must be an array.");
  }

  const seenIds = new Set();
  let total = 0n;

  for (const entry of balances) {
    if (
      entry === null ||
      typeof entry !== "object" ||
      !("id" in entry) ||
      entry.id === null ||
      entry.id === undefined
    ) {
      throw new ApiError(400, "Each balance must have an ID.");
    }

    const idKey = `${typeof entry.id}:${String(entry.id)}`;
    if (seenIds.has(idKey)) {
      throw new ApiError(400, "Balance IDs must be unique.");
    }
    seenIds.add(idKey);

    if (!Number.isSafeInteger(entry.balancePaise)) {
      throw new ApiError(400, "Balances must be safe integer paise amounts.");
    }
    total += BigInt(entry.balancePaise);
  }

  if (total !== 0n) {
    throw new ApiError(400, "Balances must sum to zero.");
  }

  return balances.map(({ id, balancePaise }) => ({ id, balancePaise }));
};

const sortByLargestMagnitude = (balances) =>
  balances.sort(
    (left, right) =>
      Math.abs(right.balancePaise) - Math.abs(left.balancePaise) ||
      compareIds(left.id, right.id),
  );

export const greedyTransfers = (balances) => {
  const normalized = normalizeBalances(balances);
  const debtors = sortByLargestMagnitude(
    normalized.filter(({ balancePaise }) => balancePaise < 0),
  );
  const creditors = sortByLargestMagnitude(
    normalized.filter(({ balancePaise }) => balancePaise > 0),
  );
  const transfers = [];
  let debtorIndex = 0;
  let creditorIndex = 0;

  while (debtorIndex < debtors.length && creditorIndex < creditors.length) {
    const debtor = debtors[debtorIndex];
    const creditor = creditors[creditorIndex];
    const amountPaise = Math.min(
      -debtor.balancePaise,
      creditor.balancePaise,
    );

    transfers.push({
      from: debtor.id,
      to: creditor.id,
      amountPaise,
    });

    debtor.balancePaise += amountPaise;
    creditor.balancePaise -= amountPaise;

    if (debtor.balancePaise === 0) debtorIndex += 1;
    if (creditor.balancePaise === 0) creditorIndex += 1;
  }

  return transfers;
};

export const exactMinTransfers = (balances, { maxNonZero = 20 } = {}) => {
  if (!Number.isSafeInteger(maxNonZero) || maxNonZero < 0) {
    throw new ApiError(400, "maxNonZero must be a non-negative integer.");
  }

  const normalized = normalizeBalances(balances)
    .filter(({ balancePaise }) => balancePaise !== 0)
    .sort((left, right) => compareIds(left.id, right.id));

  const count = normalized.length;
  if (count > maxNonZero) return null;
  if (count > 30) {
    throw new ApiError(400, "Exact optimization supports at most 30 balances.");
  }
  if (count === 0) return [];

  const stateCount = 2 ** count;
  const totalMagnitude = normalized.reduce(
    (sum, { balancePaise }) => sum + BigInt(Math.abs(balancePaise)),
    0n,
  );
  const useBigIntSums = totalMagnitude > 2_147_483_647n;
  const subsetSums = useBigIntSums
    ? new BigInt64Array(stateCount)
    : new Int32Array(stateCount);
  const dp = new Uint8Array(stateCount);
  const removedIndex = new Uint8Array(stateCount);

  for (let mask = 1; mask < stateCount; mask += 1) {
    const lowestBit = mask & -mask;
    const bitIndex = 31 - Math.clz32(lowestBit);
    const previousMask = mask ^ lowestBit;
    const balancePaise = normalized[bitIndex].balancePaise;
    subsetSums[mask] =
      subsetSums[previousMask] +
      (useBigIntSums ? BigInt(balancePaise) : balancePaise);

    const zeroSumBonus =
      subsetSums[mask] === (useBigIntSums ? 0n : 0) ? 1 : 0;
    let bestGroups = -1;
    let bestIndex = -1;
    for (let remainingBits = mask; remainingBits !== 0; ) {
      const bit = remainingBits & -remainingBits;
      const index = 31 - Math.clz32(bit);
      const candidate = dp[mask ^ bit] + zeroSumBonus;
      if (candidate > bestGroups) {
        bestGroups = candidate;
        bestIndex = index;
      }
      remainingBits ^= bit;
    }

    dp[mask] = bestGroups;
    removedIndex[mask] = bestIndex;
  }

  const zeroSumMasks = [];
  let mask = stateCount - 1;

  while (mask !== 0) {
    const previousMask = mask ^ 2 ** removedIndex[mask];
    if (
      subsetSums[mask] === (useBigIntSums ? 0n : 0) &&
      dp[mask] === dp[previousMask] + 1
    ) {
      zeroSumMasks.push(mask);
    }
    mask = previousMask;
  }

  const transfers = [];
  for (let groupIndex = 0; groupIndex < zeroSumMasks.length; groupIndex += 1) {
    const zeroSumMask = zeroSumMasks[groupIndex];
    const nextZeroSumMask = zeroSumMasks[groupIndex + 1] ?? 0;
    const groupMask = zeroSumMask ^ nextZeroSumMask;
    const group = [];
    for (let index = 0; index < count; index += 1) {
      const bit = 2 ** index;
      if ((groupMask & bit) !== 0) group.push(normalized[index]);
    }

    transfers.push(...greedyTransfers(group));
  }

  return transfers;
};

export const applyTransfers = (balances, transfers) => {
  const normalized = normalizeBalances(balances);
  if (!Array.isArray(transfers)) {
    throw new ApiError(400, "Transfers must be an array.");
  }

  const remaining = new Map(
    normalized.map(({ id, balancePaise }) => [id, balancePaise]),
  );

  for (const transfer of transfers) {
    if (
      transfer === null ||
      typeof transfer !== "object" ||
      transfer.from === transfer.to ||
      !remaining.has(transfer.from) ||
      !remaining.has(transfer.to) ||
      !Number.isSafeInteger(transfer.amountPaise) ||
      transfer.amountPaise <= 0
    ) {
      throw new ApiError(400, "Invalid transfer.");
    }

    const fromBalance = remaining.get(transfer.from) + transfer.amountPaise;
    const toBalance = remaining.get(transfer.to) - transfer.amountPaise;
    if (!Number.isSafeInteger(fromBalance) || !Number.isSafeInteger(toBalance)) {
      throw new ApiError(400, "Transfer results exceed safe integer balances.");
    }
    remaining.set(transfer.from, fromBalance);
    remaining.set(transfer.to, toBalance);
  }

  return normalized.map(({ id }) => ({
    id,
    balancePaise: remaining.get(id),
  }));
};
