import Friendship from "../../models/Friendship.model.js";
import { ApiError } from "../../utils/ApiError.js";
import { sum, subtract } from "../../utils/money.js";
import { allocate } from "./splitEngine.js";
import { paiseToRupees, rupeesToPaise } from "./expenseMoney.js";

export const buildSplits = async ({
  paidBy,
  totalPaise,
  splits = [],
  session,
}) => {
  if (!Array.isArray(splits)) {
    throw new ApiError(400, "Splits must be an array.");
  }

  const payerId = paidBy.toString();
  const seenUsers = new Set();
  const friendSplits = [];
  let payerInput;

  for (const split of splits) {
    const userId = split?.user?.toString();
    if (!userId || split.amount === undefined || split.amount === null) {
      throw new ApiError(400, "Invalid split data.");
    }

    if (seenUsers.has(userId)) {
      throw new ApiError(400, `Duplicate user in splits: ${userId}`);
    }
    seenUsers.add(userId);

    const amountPaise = rupeesToPaise(split.amount);
    if (userId === payerId) {
      payerInput = amountPaise;
    } else {
      friendSplits.push({ user: split.user, userId, amountPaise });
    }
  }

  for (const split of friendSplits) {
    let friendshipQuery = Friendship.findOne({
      $or: [
        { user1: paidBy, user2: split.user },
        { user1: split.user, user2: paidBy },
      ],
    });

    if (session) {
      friendshipQuery = friendshipQuery.session(session);
    }

    if (!(await friendshipQuery)) {
      throw new ApiError(400, "Split includes a user who is not your friend.");
    }
  }

  const friendTotalPaise = sum(friendSplits.map((split) => split.amountPaise));
  const hasExplicitPayer = payerInput !== undefined;
  const payerPaise =
    hasExplicitPayer
      ? payerInput
      : subtract(totalPaise, friendTotalPaise);

  if (payerPaise < 0) {
    throw new ApiError(400, "Split amounts exceed the total amount.");
  }
  if (
    hasExplicitPayer &&
    sum([payerInput, ...friendSplits.map((split) => split.amountPaise)]) !==
      totalPaise
  ) {
    throw new ApiError(
      400,
      "Split amounts must equal the total amount exactly.",
    );
  }

  // The payer is first so any engine tie-break always favors the payer.
  const participants = [payerId, ...friendSplits.map((split) => split.userId)];
  const allocation = allocate({
    totalPaise,
    participants,
    strategy: "exact",
    inputs: {
      [payerId]: payerPaise,
      ...Object.fromEntries(
        friendSplits.map((split) => [split.userId, split.amountPaise]),
      ),
    },
  });

  const userById = new Map([
    [payerId, paidBy],
    ...friendSplits.map((split) => [split.userId, split.user]),
  ]);
  return allocation
    .filter(
      ({ userId, amountPaise }) =>
        userId !== payerId ||
        hasExplicitPayer ||
        splits.length === 0 ||
        amountPaise > 0,
    )
    .map(({ userId, amountPaise }) => ({
      user: userById.get(userId),
      amount: paiseToRupees(amountPaise),
      status: userId === payerId ? "accepted" : "pending",
    }));
};
