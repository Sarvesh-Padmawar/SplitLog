import Joi from "joi";

/**
 * Custom helper to validate MongoDB ObjectIds in schemas.
 */
const objectId = (value, helpers) => {
  if (!value.match(/^[0-9a-fA-F]{24}$/)) {
    return helpers.message('"{{#label}}" must be a valid MongoDB ObjectId');
  }
  return value;
};

const rupeeAmount = (allowZero = false) => {
  const pattern = /^\d+(?:\.\d{1,2})?$/;
  const isAllowed = (value) =>
    pattern.test(String(value)) &&
    (allowZero ? Number(value) >= 0 : Number(value) > 0);

  return Joi.alternatives().try(
    Joi.string()
      .pattern(pattern)
      .custom((value, helpers) =>
        isAllowed(value) ? value : helpers.error("any.invalid"),
      ),
    Joi.number()
      .strict()
      .custom((value, helpers) =>
        isAllowed(value) ? value : helpers.error("any.invalid"),
      ),
  );
};

/**
 * Validates inputs for creating a new group.
 */
export const validateCreateGroup = (data) => {
  const schema = Joi.object({
    name: Joi.string().trim().min(3).max(50).required().messages({
      "string.empty": "Group name is required",
      "string.min": "Group name must be at least 3 characters",
      "string.max": "Group name cannot exceed 50 characters",
      "any.required": "Group name is required",
    }),
    description: Joi.string().trim().max(200).allow("").messages({
      "string.max": "Description cannot exceed 200 characters",
    }),
  });

  const { error, value } = schema.validate(data);
  if (error) {
    return { error: error.details[0].message };
  }
  return { error: null, value };
};

/**
 * Validates inputs for updating an existing group's basic details.
 */
export const validateUpdateGroup = (data) => {
  const schema = Joi.object({
    name: Joi.string().trim().min(3).max(50).required().messages({
      "string.empty": "Group name is required",
      "string.min": "Group name must be at least 3 characters",
      "string.max": "Group name cannot exceed 50 characters",
      "any.required": "Group name is required",
    }),
    description: Joi.string().trim().max(200).allow("").messages({
      "string.max": "Description cannot exceed 200 characters",
    }),
  });

  const { error, value } = schema.validate(data);
  if (error) {
    return { error: error.details[0].message };
  }
  return { error: null, value };
};

/**
 * Validates inputs for adding a member to a group.
 */
export const validateAddMember = (data) => {
  const schema = Joi.object({
    username: Joi.string().trim().lowercase().min(6).required().messages({
      "string.empty": "Username is required",
      "string.min": "Username must be at least 6 characters",
      "any.required": "Username is required",
    }),
  });

  const { error, value } = schema.validate(data);
  if (error) {
    return { error: error.details[0].message };
  }
  return { error: null, value };
};

export const validateRemoveMember = (data) => {
  const schema = Joi.object({
    reason: Joi.string().trim().max(200).allow(""),
  });

  const { error, value } = schema.validate(data);
  if (error) {
    return { error: error.details[0].message };
  }
  return { error: null, value };
};

/**
 * Validates inputs for creating a new group expense.
 */
export const validateCreateGroupExpense = (data) => {
  const schema = Joi.object({
    totalAmount: rupeeAmount().required().messages({
      "number.base": "Total amount must be a number",
      "number.positive": "Total amount must be greater than zero",
      "any.required": "Total amount is required",
      "any.invalid": "Total amount must be positive with no more than two decimal places",
    }),
    description: Joi.string().trim().required().messages({
      "string.empty": "Description is required",
      "any.required": "Description is required",
    }),
    category: Joi.string().trim().lowercase().valid("food", "travel", "rent", "shopping", "other").default("other").messages({
      "any.only": "Invalid category. Must be one of: food, travel, rent, shopping, other",
    }),
    clientRequestId: Joi.string().trim().min(1).max(128),
    splits: Joi.array().items(
      Joi.object({
        user: Joi.string().custom(objectId).required().messages({
          "string.empty": "Split user ID is required",
          "any.required": "Split user ID is required",
        }),
        amount: rupeeAmount(true).required().messages({
          "number.base": "Split amount must be a number",
          "number.positive": "Split amount must be greater than zero",
          "any.required": "Split amount is required",
          "any.invalid": "Split amount must be non-negative with no more than two decimal places",
        }),
      })
    ).min(1).required().messages({
      "array.min": "At least one split is required",
      "any.required": "Splits array is required",
    }),
  });

  const { error, value } = schema.validate(data);
  if (error) {
    return { error: error.details[0].message };
  }
  return { error: null, value };
};

/**
 * Validates route parameters containing groupId.
 */
export const validateGroupId = (data) => {
  const schema = Joi.object({
    groupId: Joi.string().custom(objectId).required().messages({
      "string.empty": "Group ID is required",
      "any.required": "Group ID is required",
    }),
  });

  const { error, value } = schema.validate(data);
  if (error) {
    return { error: error.details[0].message };
  }
  return { error: null, value };
};

/**
 * Validates settle-up request body inside a group.
 */
export const validateGroupSettleUp = (data) => {
  const schema = Joi.object({
    toUserId: Joi.string().custom(objectId).required().messages({
      "string.empty": "Creditor user ID is required",
      "any.required": "Creditor user ID is required",
    }),
    amount: Joi.number().positive().required().messages({
      "number.base": "Settlement amount must be a number",
      "number.positive": "Settlement amount must be greater than zero",
      "any.required": "Settlement amount is required",
    }),
  });

  const { error, value } = schema.validate(data);
  if (error) {
    return { error: error.details[0].message };
  }
  return { error: null, value };
};