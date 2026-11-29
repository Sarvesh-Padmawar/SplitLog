/** Maximum supported amount: Number.MAX_SAFE_INTEGER paise. */
export const MAX_PAISE = Number.MAX_SAFE_INTEGER;
export const MAX_RUPEES = "90071992547409.91";

const MAX_PAISE_BIGINT = BigInt(MAX_PAISE);
const MAX_RUPEE_DIGITS = "90071992547409";

const requireSafeIntegerPaise = (value, name = "paise") => {
  if (!Number.isSafeInteger(value)) {
    throw new TypeError(`${name} must be a safe integer number of paise.`);
  }
  return BigInt(value);
};

const toSafeIntegerPaise = (value, name = "result") => {
  if (value > MAX_PAISE_BIGINT || value < -MAX_PAISE_BIGINT) {
    throw new RangeError(`${name} exceeds the safe-integer paise limit.`);
  }
  return Number(value);
};

export const parseRupees = (rupees) => {
  if (typeof rupees !== "string") {
    throw new TypeError("Rupees must be provided as a decimal string.");
  }

  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(rupees);
  if (!match) {
    throw new TypeError(
      "Rupees must be a non-negative decimal string with at most two decimal places.",
    );
  }

  const wholeRupees = match[1].replace(/^0+(?=\d)/, "");
  if (wholeRupees.length > MAX_RUPEE_DIGITS.length) {
    throw new RangeError(`Rupees cannot exceed ₹${MAX_RUPEES}.`);
  }

  const fraction = (match[2] || "").padEnd(2, "0");
  const paise = BigInt(wholeRupees) * 100n + BigInt(fraction || "0");

  if (paise > MAX_PAISE_BIGINT) {
    throw new RangeError(`Rupees cannot exceed ₹${MAX_RUPEES}.`);
  }

  return Number(paise);
};

export const formatRupees = (paise) => {
  const value = requireSafeIntegerPaise(paise);
  const isNegative = value < 0n;
  const absoluteValue = isNegative ? -value : value;
  const rupees = absoluteValue / 100n;
  const remainingPaise = (absoluteValue % 100n).toString().padStart(2, "0");

  return `${isNegative ? "-" : ""}${rupees}.${remainingPaise}`;
};

export const add = (leftPaise, rightPaise) => {
  const left = requireSafeIntegerPaise(leftPaise, "left paise");
  const right = requireSafeIntegerPaise(rightPaise, "right paise");
  return toSafeIntegerPaise(left + right);
};

export const subtract = (leftPaise, rightPaise) => {
  const left = requireSafeIntegerPaise(leftPaise, "left paise");
  const right = requireSafeIntegerPaise(rightPaise, "right paise");
  return toSafeIntegerPaise(left - right);
};

export const sum = (paiseValues) => {
  if (!Array.isArray(paiseValues)) {
    throw new TypeError("Paise values must be provided as an array.");
  }

  const total = paiseValues.reduce(
    (currentTotal, value, index) =>
      currentTotal +
      requireSafeIntegerPaise(value, `paise value at index ${index}`),
    0n,
  );

  return toSafeIntegerPaise(total);
};
