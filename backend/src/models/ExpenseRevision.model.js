import mongoose from "mongoose";

const snapshotSplitSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    amountPaise: {
      type: Number,
      required: true,
      min: 0,
      validate: {
        validator: Number.isSafeInteger,
        message: "Split amount must be a safe integer number of paise.",
      },
    },
    status: {
      type: String,
      enum: ["pending", "accepted", "rejected"],
      required: true,
    },
  },
  { _id: false },
);

const snapshotSchema = new mongoose.Schema(
  {
    totalPaise: {
      type: Number,
      required: true,
      min: 0,
      validate: {
        validator: Number.isSafeInteger,
        message: "Expense total must be a safe integer number of paise.",
      },
    },
    currency: { type: String, enum: ["INR"], default: "INR", required: true },
    category: { type: String, default: "other" },
    description: { type: String },
    date: { type: Date, required: true },
    paidBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    group: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Group",
      default: null,
    },
    splits: { type: [snapshotSplitSchema], required: true },
  },
  { _id: false },
);

const expenseRevisionSchema = new mongoose.Schema(
  {
    expenseId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Expense",
      required: true,
      index: true,
    },
    revisionNumber: {
      type: Number,
      required: true,
      min: 1,
      validate: {
        validator: Number.isSafeInteger,
        message: "Revision number must be a safe integer.",
      },
    },
    action: {
      type: String,
      enum: ["created", "edited", "deleted"],
      required: true,
    },
    actor: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    createdAt: { type: Date, default: Date.now, immutable: true },
    reason: { type: String, trim: true },
    before: { type: snapshotSchema, default: null },
    after: { type: snapshotSchema, default: null },
  },
  { versionKey: false },
);

expenseRevisionSchema.index(
  { expenseId: 1, revisionNumber: 1 },
  { unique: true },
);

const immutableError = () =>
  new Error("ExpenseRevision records are append-only and cannot be changed.");

for (const operation of [
  "update",
  "updateOne",
  "updateMany",
  "replaceOne",
  "findOneAndUpdate",
  "deleteOne",
  "deleteMany",
  "findOneAndDelete",
  "findOneAndRemove",
]) {
  expenseRevisionSchema.pre(operation, function rejectQueryMutation() {
    throw immutableError();
  });
}

expenseRevisionSchema.pre(
  "remove",
  { document: true, query: false },
  function rejectDocumentRemoval() {
    throw immutableError();
  },
);

export default mongoose.model("ExpenseRevision", expenseRevisionSchema);
