import { formatRupees, parseRupees } from "../../utils/money.js";
import { ApiError } from "../../utils/ApiError.js";

const invalidAmount = () =>
  new ApiError(
    400,
    "Invalid amount. Use a non-negative rupee value with no more than two decimal places.",
  );

export const rupeesToPaise = (rupees) => {
  const value = typeof rupees === "number" ? String(rupees) : rupees;
  if (typeof value !== "string") {
    throw invalidAmount();
  }

  try {
    return parseRupees(value);
  } catch (error) {
    if (error instanceof TypeError || error instanceof RangeError) {
      throw invalidAmount();
    }
    throw error;
  }
};

export const paiseToRupees = (paise) => {
  if (!Number.isSafeInteger(paise) || paise < 0) {
    throw invalidAmount();
  }

  const rupees = Number(formatRupees(paise));
  if (rupeesToPaise(rupees) !== paise) {
    throw invalidAmount();
  }
  return rupees;
};
