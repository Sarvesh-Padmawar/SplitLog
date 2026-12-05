import mongoose from "mongoose";

const groupMemberSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    status: {
      type: String,
      enum: ["active", "left", "removed"],
      default: "active",
      required: true,
    },
    joinedAt: {
      type: Date,
      default: Date.now,
      required: true,
    },
    firstJoinedAt: {
      type: Date,
      default: Date.now,
      required: true,
    },
    leftAt: {
      type: Date,
      default: null,
    },
    removedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    removeReason: {
      type: String,
      trim: true,
      default: null,
    },
  },
  { _id: false },
);

const groupSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },

    description: {
      type: String,
      trim: true,
      default: "",
    },

    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    members: {
      type: [groupMemberSchema],
      default: [],
    },

    isActive: {
      type: Boolean,
      default: true,
    },

    // Transaction conflict token for leaveGroup versus createGroupExpense.
    balanceVersion: {
      type: Number,
      default: 0,
    },
  },
  {
    timestamps: true,
  }
);

groupSchema.index({ "members.user": 1, "members.status": 1 });
groupSchema.index({ createdBy: 1 });
groupSchema.index({
  isActive: 1,
  "members.user": 1,
  "members.status": 1,
  createdAt: -1,
});

export default mongoose.model("Group", groupSchema);