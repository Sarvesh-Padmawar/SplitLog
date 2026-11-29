import Expense from "../../models/Expense.model.js";
import { ApiError } from "../../utils/ApiError.js";
import { rupeesToPaise } from "./expenseMoney.js";

export const findExpenseByClientRequestId = async (
  paidBy,
  clientRequestId,
  session,
) => {
  let query = Expense.findOne({ paidBy, clientRequestId });
  if (session) {
    query = query.session(session);
  }
  return query;
};

export const assertSameExpenseRequest = (existing, request) => {
  const existingSplits = existing.splits
    .map((split) => [
      split.user.toString(),
      rupeesToPaise(split.amount),
    ])
    .sort(([userA], [userB]) => userA.localeCompare(userB));
  const requestedSplits = request.splits
    .map((split) => [
      split.user.toString(),
      rupeesToPaise(split.amount),
    ])
    .sort(([userA], [userB]) => userA.localeCompare(userB));

  const sameDate =
    request.date === undefined ||
    new Date(existing.date).getTime() === new Date(request.date).getTime();
  const samePayload =
    existing.paidBy.toString() === request.paidBy.toString() &&
    existing.group?.toString() === request.group?.toString() &&
    rupeesToPaise(existing.totalAmount) === rupeesToPaise(request.totalAmount) &&
    JSON.stringify(existingSplits) === JSON.stringify(requestedSplits) &&
    existing.description === request.description?.trim() &&
    existing.location === request.location?.trim() &&
    (existing.category || "other") === (request.category || "other") &&
    sameDate;

  if (!samePayload) {
    throw new ApiError(409, "This clientRequestId was already used for a different expense.");
  }
};

export const isDuplicateKeyError = (error) => error?.code === 11000;
