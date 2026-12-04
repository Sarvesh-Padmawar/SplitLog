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
    location: { type: String },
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

expenseRevisionSchema.pre("validate", function validateSnapshotShape() {
  if (this.action === "created" && (this.before !== null || !this.after)) {
    this.invalidate("before", "Created revisions require a null before and an after snapshot.");
  }
  if (this.action === "edited" && (!this.before || !this.after)) {
    this.invalidate("after", "Edited revisions require before and after snapshots.");
  }
  if (this.action === "deleted" && (!this.before || this.after !== null)) {
    this.invalidate("after", "Deleted revisions require a before and a null after snapshot.");
  }
});

const immutableError = () =>
  new Error("ExpenseRevision records are append-only and cannot be changed.");

expenseRevisionSchema.pre("save", function rejectExistingDocumentSave() {
  if (!this.isNew) {
    throw immutableError();
  }
});

for (const operation of [
  "update",
  "updateOne",
  "updateMany",
  "replaceOne",
  "findOneAndReplace",
  "findOneAndUpdate",
  "deleteOne",
  "deleteMany",
  "findOneAndDelete",
  "findOneAndRemove",
  "bulkWrite",
]) {
  expenseRevisionSchema.pre(operation, function rejectQueryMutation() {
    throw immutableError();
  });
}

expenseRevisionSchema.pre(
  "deleteOne",
  { document: true, query: false },
  function rejectDocumentDeleteOne() {
    throw immutableError();
  },
);

expenseRevisionSchema.pre(
  "remove",
  { document: true, query: false },
  function rejectDocumentRemoval() {
    throw immutableError();
  },
);

export default mongoose.model("ExpenseRevision", expenseRevisionSchema);
