/**
 * Validators for Friend inputs.
 * Follows the same pattern as other modular validators in SplitLog.
 */

import Joi from "joi";

const objectId = Joi.string().pattern(/^[0-9a-fA-F]{24}$/);

export const validateSendRequestInput = (data) => {
  const { error, value } = Joi.object({
    toUserId: objectId.required().messages({
      "any.required": "User ID is required",
      "string.pattern.base": "User ID must be a valid MongoDB ObjectId",
    }),
  }).validate(data);

  if (error) {
    return { error: error.details[0].message };
  }
  return { error: null, value };
};

export const validateActionRequestInput = (data) => {
  const { error, value } = Joi.object({
    requestId: objectId.required().messages({
      "any.required": "Request ID is required",
      "string.pattern.base": "Request ID must be a valid MongoDB ObjectId",
    }),
  }).validate(data);

  if (error) {
    return { error: error.details[0].message };
  }
  return { error: null, value };
};

export const validateSearchUsernameInput = (data) => {
  const { error, value } = Joi.object({
    username: Joi.string().trim().min(1).required(),
  }).validate(data);

  if (error) {
    return { error: error.details[0].message };
  }
  return { error: null, value };
};
