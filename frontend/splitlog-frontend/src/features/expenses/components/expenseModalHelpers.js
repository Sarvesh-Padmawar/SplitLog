export function amountToPaise(value) {
  const [whole, fraction = ""] = String(value).split(".");
  if (!/^\d+$/.test(whole) || !/^\d{0,2}$/.test(fraction)) return NaN;
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

export function paiseToAmount(paise) {
  return Number((paise / 100).toFixed(2));
}

export function createExpenseResetState({
  type,
  payerId,
  friendIds = [],
  memberIds = [],
  initialFriendIds = [],
}) {
  const validIds = new Set(type === "group" ? memberIds : friendIds);
  const preselectedIds =
    type === "group" ? memberIds : initialFriendIds;
  const selectedIds = [...new Set(preselectedIds)]
    .filter((id) => id && id !== payerId && validIds.has(id));

  return {
    selectedIds,
    splitAmounts: Object.fromEntries(selectedIds.map((id) => [id, ""])),
  };
}

export function buildExpensePayload({
  type,
  payerId,
  totalAmount,
  selectedIds,
  currentParticipantIds,
  splitAmounts,
  description,
  location,
  category,
  date,
  clientRequestId,
}) {
  const validIds = new Set(currentParticipantIds);
  const validSelectedIds = [...new Set(selectedIds)].filter(
    (id) => id && id !== payerId && validIds.has(id),
  );
  const splitFor = (user) => ({
    user,
    amount: Number(splitAmounts[user]),
  });

  if (type === "group") {
    const payerSharePaise =
      amountToPaise(totalAmount) -
      validSelectedIds.reduce((sum, userId) => sum + amountToPaise(splitAmounts[userId]), 0);

    return {
      totalAmount: Number(totalAmount),
      description: description.trim(),
      category,
      splits: [
        { user: payerId, amount: paiseToAmount(payerSharePaise) },
        ...validSelectedIds.map(splitFor),
      ],
      clientRequestId,
    };
  }

  return {
    totalAmount: Number(totalAmount),
    splits: validSelectedIds.map(splitFor),
    description: description.trim(),
    location: location.trim(),
    category,
    date,
    clientRequestId,
  };
}

export function buildExpenseEditPayload({
  payerId,
  totalAmount,
  selectedIds,
  currentParticipantIds,
  splitAmounts,
  description,
  location,
  category,
  date,
}) {
  const validIds = new Set(currentParticipantIds);
  const splits = [...new Set(selectedIds)]
    .filter((id) => id && id !== payerId && validIds.has(id))
    .map((user) => ({ user, amount: Number(splitAmounts[user]) }));

  return {
    totalAmount: Number(totalAmount),
    splits,
    description: description.trim(),
    location: location.trim(),
    category,
    date,
  };
}
