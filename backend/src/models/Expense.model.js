import mongoose from "mongoose";

const splitSchema=new mongoose.Schema({
    user:{
        type:mongoose.Schema.Types.ObjectId,
        ref:"User",
        required:true,
    },
    amountPaise:{
        type:Number,
        required:true,
        min:0,
        validate: {
          validator: Number.isSafeInteger,
          message: "Split amount must be a safe integer number of paise.",
        },
    },
    status: {
      type: String,
      enum: ["pending", "accepted", "rejected"],
      default: "pending",
    },


},{_id:false});

const expenseSchema = new mongoose.Schema(
  {
    paidBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    totalPaise: {
      type: Number,
      required: true,
      min: 0,
      validate: {
        validator: Number.isSafeInteger,
        message: "Expense total must be a safe integer number of paise.",
      },
    },
    currency: {
      type: String,
      enum: ["INR"],
      default: "INR",
      required: true,
    },
    settlementLockVersion: {
      type: Number,
      default: 0,
      min: 0,
    },
    clientRequestId: {
      type: String,
      minlength: 1,
      maxlength: 128,
    },
    deletedAt: {
      type: Date,
      default: null,
    },
    deletedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    deleteReason: {
      type: String,
      trim: true,
      default: null,
    },
    revisionCount: {
      type: Number,
      default: 0,
      min: 0,
      validate: {
        validator: Number.isSafeInteger,
        message: "Revision count must be a safe integer.",
      },
    },

    splits: {
      type: [splitSchema],
      required: true,
    },

    description: {
      type: String,
      trim: true,
    },

    location: {
      type: String,
      trim: true,
    },
    date: {
      type: Date,
      default: Date.now,
    },
    category: {
  type: String,
  enum: ["food", "travel", "rent", "shopping", "other"],
  default: "other",
},
    group: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Group",
      default: null,
    }
  },
  {
    timestamps: true, // adds createdAt & updatedAt
  },
);


// Compound indexes for optimized query performance and preventing in-memory sorts
expenseSchema.index(
  { paidBy: 1, date: -1 },
  { partialFilterExpression: { deletedAt: null } },
);
expenseSchema.index(
  { "splits.user": 1, date: -1 },
  { partialFilterExpression: { deletedAt: null } },
);
expenseSchema.index(
  { group: 1, date: -1 },
  { partialFilterExpression: { deletedAt: null } },
);
expenseSchema.index(
  { paidBy: 1, clientRequestId: 1 },
  {
    unique: true,
    partialFilterExpression: {
      clientRequestId: { $exists: true, $type: "string" },
    },
  },
);

export default mongoose.model("Expense", expenseSchema);
