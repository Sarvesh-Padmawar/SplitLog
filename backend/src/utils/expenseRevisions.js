const getId = (value) => {
  if (value === null || value === undefined) return value;
  return value._id?.toString?.() ?? value.toString();
};

export const activeExpenseFilter = (filter = {}) => ({
  ...filter,
  deletedAt: null,
});

export const createExpenseSnapshot = (expense) => ({
  totalPaise: expense.totalPaise,
  currency: expense.currency || "INR",
  category: expense.category || "other",
  description: expense.description,
  date: expense.date ? new Date(expense.date) : new Date(expense.createdAt),
  paidBy: getId(expense.paidBy),
  group: getId(expense.group) ?? null,
  splits: (expense.splits || []).map((split) => ({
    user: getId(split.user),
    amountPaise: split.amountPaise,
    status: split.status,
  })),
});

const canonicalSnapshot = (snapshot) => {
  if (!snapshot) return snapshot;
  return {
    ...snapshot,
    date: snapshot.date ? new Date(snapshot.date).toISOString() : null,
    paidBy: getId(snapshot.paidBy),
    group: getId(snapshot.group) ?? null,
    splits: (snapshot.splits || []).map((split) => ({
      user: getId(split.user),
      amountPaise: split.amountPaise,
      status: split.status,
    })),
  };
};

export const expenseSnapshotsEqual = (left, right) =>
  JSON.stringify(canonicalSnapshot(left)) ===
  JSON.stringify(canonicalSnapshot(right));

export const replayExpenseRevisions = (revisions) => {
  let state = null;
  for (const revision of [...revisions].sort(
    (left, right) => left.revisionNumber - right.revisionNumber,
  )) {
    if (revision.action === "created" || revision.action === "edited") {
      state = revision.after;
    } else if (revision.action === "deleted") {
      state = null;
    }
  }
  return state;
};
