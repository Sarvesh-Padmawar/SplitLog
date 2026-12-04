import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import Expense from "../../models/Expense.model.js";
import ExpenseRevision from "../../models/ExpenseRevision.model.js";
import FriendRequest from "../../models/FriendRequest.model.js";
import Friendship from "../../models/Friendship.model.js";
import Group from "../../models/Group.model.js";
import Notification from "../../models/Notification.model.js";
import Settlement from "../../models/Settlement.model.js";
import User from "../../models/User.model.js";

const models = [
  Expense,
  ExpenseRevision,
  FriendRequest,
  Friendship,
  Group,
  Notification,
  Settlement,
  User,
];

let replicaSet;

const assertInMemoryUri = (uri) => {
  const parsedUri = new URL(uri);
  const isLoopback = ["127.0.0.1", "::1", "localhost"].includes(
    parsedUri.hostname,
  );

  if (
    parsedUri.protocol !== "mongodb:"
    || !isLoopback
    || !parsedUri.searchParams.has("replicaSet")
  ) {
    throw new Error("Integration tests may connect only to an in-memory replica set.");
  }
};

export const startInMemoryMongo = async () => {
  if (mongoose.connection.readyState !== 0 || replicaSet) {
    throw new Error("In-memory MongoDB is already running or Mongoose is connected.");
  }

  replicaSet = await MongoMemoryReplSet.create({
    binary: { version: process.env.MONGOMS_VERSION || "7.0.14" },
    replSet: {
      count: 1,
      storageEngine: "wiredTiger",
    },
  });

  try {
    const uri = replicaSet.getUri();
    assertInMemoryUri(uri);
    await mongoose.connect(uri, { dbName: "splitlog_integration" });

    const parsedUri = new URL(uri);
    if (
      mongoose.connection.host !== parsedUri.hostname
      || mongoose.connection.name !== "splitlog_integration"
    ) {
      throw new Error(
        "Mongoose connected outside the in-memory integration database.",
      );
    }

    await Promise.all(models.map((model) => model.init()));
  } catch (error) {
    const failedReplicaSet = replicaSet;
    replicaSet = undefined;
    try {
      if (mongoose.connection.readyState !== 0) {
        await mongoose.disconnect();
      }
    } finally {
      await failedReplicaSet.stop();
    }
    throw error;
  }
};

export const clearDatabase = async () => {
  if (mongoose.connection.readyState !== 1) {
    throw new Error("Cannot clear collections while Mongoose is disconnected.");
  }

  await Promise.all(
    Object.values(mongoose.connection.collections).map((collection) =>
      collection.deleteMany({}),
    ),
  );
};

export const stopInMemoryMongo = async () => {
  const activeReplicaSet = replicaSet;
  replicaSet = undefined;

  try {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
  } finally {
    if (activeReplicaSet) {
      await activeReplicaSet.stop();
    }
  }
};
