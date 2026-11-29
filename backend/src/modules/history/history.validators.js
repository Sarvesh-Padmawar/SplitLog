import Joi from "joi";

/**
 * Validators for History inputs.
 * Follows the same pattern as other modular validators in SplitLog.
 */

export const validateGetHistoryInput = (data) => {
  const { error, value } = Joi.object({
    friendId: Joi.string().pattern(/^[0-9a-fA-F]{24}$/).required().messages({
      "any.required": "Friend ID is required",
      "string.pattern.base": "Friend ID must be a valid MongoDB ObjectId",
    }),
  }).validate(data);

  if (error) {
    return { error: error.details[0].message };
  }
  return { error: null, value };
};
