/**
 * Validators for Settlement inputs.
 * Follows the same pattern as the Auth and Expenses modules.
 */

import Joi from "joi";

const objectId = Joi.string().pattern(/^[0-9a-fA-F]{24}$/);

export const validateCreateSettlementInput = (data) => {
  const { error, value } = Joi.object({
    friendId: objectId.required().messages({
      "any.required": "Friend ID is required",
      "string.pattern.base": "Friend ID must be a valid MongoDB ObjectId",
    }),
    amount: Joi.number().positive().required().messages({
      "number.base": "Settlement amount must be a number",
      "number.positive": "Settlement amount must be greater than zero",
      "any.required": "Settlement amount is required",
    }),
  }).validate(data);

  if (error) {
    return { error: error.details[0].message };
  }

  return { error: null, value };
};

export const validateSettlementActionInput = (data) => {
  const { error, value } = Joi.object({
    settlementId: objectId.required().messages({
      "any.required": "Settlement ID is required",
      "string.pattern.base": "Settlement ID must be a valid MongoDB ObjectId",
    }),
  }).validate(data);

  if (error) {
    return { error: error.details[0].message };
  }
  return { error: null, value };
};

export const validateRejectSettlementInput = (data) => {
  const { error, value } = Joi.object({
    settlementId: objectId.required().messages({
      "any.required": "Settlement ID is required",
      "string.pattern.base": "Settlement ID must be a valid MongoDB ObjectId",
    }),
    reason: Joi.string().max(500).allow(""),
  }).validate(data);

  if (error) {
    return { error: error.details[0].message };
  }
  return { error: null, value };
};
