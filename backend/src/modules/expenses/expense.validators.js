/**
 * Validators for Expense inputs.
 * Follows the same pattern as the Auth module validators.
 */

import Joi from "joi";

const isObjectId = (value) =>
  typeof value === "string" && /^[0-9a-fA-F]{24}$/.test(value);

const isRupeeAmount = (value) => {
  const text = typeof value === "number" ? String(value) : value;
  return (
    typeof text === "string" &&
    /^\d+(?:\.\d{1,2})?$/.test(text) &&
    Number.isFinite(Number(text))
  );
};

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
    clientRequestId,
  } = data;
  const splits = data.splits === undefined ? [] : data.splits;

  if (totalAmount === undefined || totalAmount === null) {
    return { error: "Total amount is required" };
  }

  if (!isRupeeAmount(totalAmount) || Number(totalAmount) <= 0) {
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
    if (!isRupeeAmount(split.amount) || Number(split.amount) < 0) {
      return { error: "Invalid split amount" };
    }
  }

  if (
    clientRequestId !== undefined &&
    (typeof clientRequestId !== "string" ||
      clientRequestId.length === 0 ||
      clientRequestId.trim() !== clientRequestId ||
      clientRequestId.length > 128)
  ) {
    return { error: "clientRequestId must be a non-empty string of at most 128 characters" };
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
      totalAmount,
      splits: splits.map((split) => ({ user: split.user, amount: split.amount })),
      description,
      location,
      category,
      date,
      clientRequestId,
    },
  };
};

const rupeeInput = Joi.alternatives().try(
  Joi.string()
    .pattern(/^\d+(?:\.\d{1,2})?$/)
    .custom((value, helpers) =>
      Number(value) > 0 ? value : helpers.error("number.positive"),
    ),
  Joi.number().strict().positive(),
);

const previewInputSchema = Joi.object({
  totalAmount: rupeeInput.required(),
  participants: Joi.array()
    .items(Joi.string().pattern(/^[0-9a-fA-F]{24}$/))
    .min(1)
    .unique()
    .required(),
  strategy: Joi.string().valid("equal", "exact", "percent", "shares").required(),
  inputs: Joi.object()
    .pattern(
      /^[0-9a-fA-F]{24}$/,
      Joi.number().integer().min(0).strict(),
    )
    .optional(),
}).unknown(false);

export const validateSplitPreviewInput = (data) => {
  const { error, value } = previewInputSchema.validate(data);
  if (error) {
    return { error: error.details[0].message };
  }
  return { error: null, value };
};

export const validateExpenseIdInput = (expenseId) => {
  const { error, value } = Joi.string()
    .pattern(/^[0-9a-fA-F]{24}$/)
    .required()
    .validate(expenseId);
  if (error) {
    return { error: "Invalid expense ID" };
  }
  return { error: null, value };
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
