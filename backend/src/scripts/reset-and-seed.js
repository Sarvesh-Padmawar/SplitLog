import bcrypt from "bcrypt";
import dotenv from "dotenv";
import mongoose from "mongoose";
import Expense from "../models/Expense.model.js";
import FriendRequest from "../models/FriendRequest.model.js";
import Friendship from "../models/Friendship.model.js";
import Group from "../models/Group.model.js";
import Notification from "../models/Notification.model.js";
import Settlement from "../models/Settlement.model.js";
import User from "../models/User.model.js";
import { allocate } from "../modules/expenses/splitEngine.js";

dotenv.config();

const DEMO_PASSWORD = "SplitLogDemo123!";
const modelsToReset = [
  Notification,
  Settlement,
  Expense,
  FriendRequest,
  Friendship,
  Group,
  User,
];

const getCollectionCounts = async () =>
  Object.fromEntries(
    await Promise.all(
      modelsToReset.map(async (model) => [
        model.collection.collectionName,
        await model.countDocuments({}),
      ]),
    ),
  );

const createExpense = async ({
  paidBy,
  totalPaise,
  participants,
  group,
  description,
  strategy = "equal",
  inputs,
}) => {
  const splits = allocate({
    totalPaise,
    participants: participants.map((user) => user._id.toString()),
    strategy,
    inputs,
  }).map(({ userId, amountPaise }) => ({
    user: participants.find((user) => user._id.toString() === userId)._id,
    amountPaise,
    status: "accepted",
  }));

  return Expense.create({
    paidBy: paidBy._id,
    totalPaise,
    currency: "INR",
    splits,
    group: group?._id ?? null,
    description,
    category: "other",
  });
};

const seed = async () => {
  const password = await bcrypt.hash(DEMO_PASSWORD, 10);
  const [alice, bob, cara, dev] = await User.create([
    {
      name: "Alice Demo",
      username: "alice_demo",
      email: "alice.demo@example.test",
      password,
      isVerified: true,
    },
    {
      name: "Bob Demo",
      username: "bob_demo",
      email: "bob.demo@example.test",
      password,
      isVerified: true,
    },
    {
      name: "Cara Demo",
      username: "cara_demo",
      email: "cara.demo@example.test",
      password,
      isVerified: true,
    },
    {
      name: "Dev Demo",
      username: "dev_demo",
      email: "dev.demo@example.test",
      password,
      isVerified: true,
    },
  ]);
  const members = [alice, bob, cara];

  const friendshipPairs = [
    [alice, bob],
    [alice, cara],
    [alice, dev],
    [bob, cara],
  ];
  await Friendship.create(
    friendshipPairs.map(([user1, user2]) => ({ user1, user2 })),
  );

  const group = await Group.create({
    name: "SplitLog Demo",
    description: "Local demo data only",
    createdBy: alice._id,
    members: members.map((member) => member._id),
  });

  const groupDinner = await createExpense({
    paidBy: alice,
    totalPaise: 10000,
    participants: members,
    group,
    description: "Dinner (100 / 3)",
  });

  const personalRide = await createExpense({
    paidBy: alice,
    totalPaise: 5000,
    participants: [alice, bob],
    description: "Taxi ride",
    strategy: "exact",
    inputs: {
      [alice._id.toString()]: 2500,
      [bob._id.toString()]: 2500,
    },
  });
  await Settlement.create({
    from: bob._id,
    to: alice._id,
    amountPaise: 2500,
    currency: "INR",
    status: "accepted",
    expenses: [personalRide._id],
    allocations: [{ expense: personalRide._id, amountPaise: 2500 }],
  });

  const groupLunch = await createExpense({
    paidBy: cara,
    totalPaise: 3000,
    participants: members,
    group,
    description: "Lunch",
  });
  await Settlement.create({
    from: bob._id,
    to: cara._id,
    amountPaise: 500,
    currency: "INR",
    status: "accepted",
    group: group._id,
    expenses: [groupLunch._id],
    allocations: [{ expense: groupLunch._id, amountPaise: 500 }],
  });
};

const run = async () => {
  if (process.env.ALLOW_DB_RESET !== "true") {
    throw new Error(
      "Refusing to reset the database. Set ALLOW_DB_RESET=true to continue.",
    );
  }
  if (!process.env.MONGO_URI) {
    throw new Error("MONGO_URI is required.");
  }

  try {
    await mongoose.connect(process.env.MONGO_URI);
    const databaseName = mongoose.connection.name;
    console.log(`Connected database: ${databaseName}`);

    if (
      process.env.NODE_ENV === "production" &&
      process.env.CONFIRM_DB_NAME !== databaseName
    ) {
      throw new Error(
        `Refusing production reset. Set CONFIRM_DB_NAME=${databaseName} to confirm.`,
      );
    }

    console.log("Collection counts before reset:", await getCollectionCounts());
    for (const model of modelsToReset) {
      await model.deleteMany({});
    }
    await seed();
    console.log("Collection counts after seed:", await getCollectionCounts());
    console.log(`Demo-only password for all seeded users: ${DEMO_PASSWORD}`);
  } finally {
    await mongoose.disconnect();
  }
};

run().catch((error) => {
  console.error("Reset-and-seed failed:", error.message);
  process.exitCode = 1;
});
