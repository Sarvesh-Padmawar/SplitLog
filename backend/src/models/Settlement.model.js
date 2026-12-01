import mongoose from "mongoose";

const settlementSchema = new mongoose.Schema(
  {
    from: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    to: {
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
        message: "Settlement amount must be a safe integer number of paise.",
      },
    },
    currency: {
      type: String,
      enum: ["INR"],
      default: "INR",
      required: true,
    },
    status: {
      type: String,
      enum: ["pending", "accepted", "rejected"],
      default: "pending",
    },
    expenses: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Expense",
      },
    ],
    group: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Group",
    },
    allocations: [
      {
        expense: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "Expense",
          required: true,
        },
        amountPaise: {
          type: Number,
          required: true,
          min: 0,
          validate: {
            validator: Number.isSafeInteger,
            message: "Allocation amount must be a safe integer number of paise.",
          },
        },
      },
    ],
  },
  { timestamps: true }
);

// Compound and single-field indexes to optimize bidirectional ledger calculations and history queries
settlementSchema.index({ from: 1, to: 1, status: 1 });
settlementSchema.index({ to: 1, from: 1, status: 1 });
settlementSchema.index({ createdAt: -1 });

export default mongoose.model("Settlement", settlementSchema);