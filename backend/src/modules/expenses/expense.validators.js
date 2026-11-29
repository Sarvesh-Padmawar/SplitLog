/**
 * Validators for Expense inputs.
 * Follows the same pattern as the Auth module validators.
 */

const isObjectId = (value) =>
  typeof value === "string" && /^[0-9a-fA-F]{24}$/.test(value);

export const validateAddExpenseInput = (data) => {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { error: "Expense data must be an object" };
  }

  const {
    totalAmount,
    description,
    location,
    category,
    date,
  } = data;
  const splits = data.splits === undefined ? [] : data.splits;

  if (totalAmount === undefined || totalAmount === null) {
    return { error: "Total amount is required" };
  }

  const parsedAmount = Number(totalAmount);
  if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
    return { error: "Invalid total amount" };
  }

  if (!Array.isArray(splits)) {
    return { error: "Splits must be an array" };
  }

  for (const split of splits) {
    if (!split || !isObjectId(split.user)) {
      return { error: "A valid user ID is required for each split" };
    }
    if (split.amount === undefined || split.amount === null) {
      return { error: "Amount is required for splits" };
    }
    const parsedSplitVal = Number(split.amount);
    if (!Number.isFinite(parsedSplitVal) || parsedSplitVal <= 0) {
      return { error: "Invalid split amount" };
    }
  }

  if (
    [description, location].some(
      (value) => value !== undefined && value !== null && typeof value !== "string",
    )
  ) {
    return { error: "Description and location must be strings" };
  }

  if (category !== undefined && category !== null && typeof category !== "string") {
    return { error: "Category must be a string" };
  }

  if (category) {
    const validCategories = ["food", "travel", "rent", "shopping", "other"];
    if (!validCategories.includes(category.toLowerCase())) {
      return { error: `Invalid category. Must be one of: ${validCategories.join(", ")}` };
    }
  }

  return {
    error: null,
    value: {
      totalAmount: parsedAmount,
      splits: splits.map((split) => ({
        user: split.user,
        amount: Number(split.amount),
      })),
      description,
      location,
      category,
      date,
    },
  };
};

export const validateRespondToSplitInput = (data) => {
  const status = data?.status;
  if (typeof status !== "string" || !status) {
    return { error: "Status is required" };
  }
  if (!["accepted", "rejected"].includes(status)) {
    return { error: "Status must be either accepted or rejected" };
  }
  return { error: null, value: { status } };
};
