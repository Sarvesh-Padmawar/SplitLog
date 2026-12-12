import bcrypt from "bcrypt";
import dotenv from "dotenv";
import mongoose from "mongoose";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import Expense from "../models/Expense.model.js";
import ExpenseRevision from "../models/ExpenseRevision.model.js";
import FriendRequest from "../models/FriendRequest.model.js";
import Friendship from "../models/Friendship.model.js";
import Group from "../models/Group.model.js";
import Notification from "../models/Notification.model.js";
import Settlement from "../models/Settlement.model.js";
import User from "../models/User.model.js";
import { allocate } from "../modules/expenses/splitEngine.js";
import {
  createExpense as createPersonalExpense,
  removeExpense,
  respondToExpenseSplit,
  updateExpense,
} from "../modules/expenses/expense.service.js";
import {
  approveSettlement,
  initiateSettlement,
} from "../modules/settlements/settlement.service.js";
import {
  addMember,
  createGroup,
  createGroupExpense,
  removeMember,
} from "../modules/group/group.service.js";
import { paiseToRupees } from "../modules/expenses/expenseMoney.js";
import { checkDatabaseSafety } from "../config/dbGuard.js";

dotenv.config();

const DEMO_PASSWORD = "SplitLogDemo123!";
const modelsToReset = [
  Notification,
  Settlement,
  ExpenseRevision,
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

const createSplitInputs = ({
  totalPaise,
  participants,
  strategy = "equal",
  inputs,
}) =>
  allocate({
    totalPaise,
    participants: participants.map((user) => user._id.toString()),
    strategy,
    inputs,
  }).map(({ userId, amountPaise }) => ({
    user: participants.find((user) => user._id.toString() === userId)._id,
    amount: paiseToRupees(amountPaise),
  }));

const createAndAcceptGroupExpense = async ({
  paidBy,
  totalPaise,
  participants,
  group,
  description,
  category = "other",
  strategy = "equal",
  inputs,
}) => {
  const splits = createSplitInputs({
    totalPaise,
    participants,
    strategy,
    inputs,
  });
  const expense = await createGroupExpense(paidBy._id, group._id, {
    totalAmount: paiseToRupees(totalPaise),
    splits,
    description,
    category,
  });
  for (const split of expense.splits) {
    if (split.user.toString() !== paidBy._id.toString()) {
      await respondToExpenseSplit({
        userId: split.user,
        expenseId: expense._id,
        status: "accepted",
      });
    }
  }
  return expense;
};

const createDirectGroupDebt = async ({
  paidBy,
  debtor,
  group,
  amountPaise,
  description,
}) =>
  createAndAcceptGroupExpense({
    paidBy,
    totalPaise: amountPaise,
    participants: [paidBy, debtor],
    group,
    description,
    strategy: "exact",
    inputs: {
      [paidBy._id.toString()]: 0,
      [debtor._id.toString()]: amountPaise,
    },
  });

const createAndAcceptPersonalExpense = async ({
  paidBy,
  totalPaise,
  participants,
  description,
  category = "other",
  date,
  strategy = "equal",
  inputs,
}) => {
  const splits = createSplitInputs({
    totalPaise,
    participants,
    strategy,
    inputs,
  });
  const expense = await createPersonalExpense({
    paidBy: paidBy._id,
    totalAmount: paiseToRupees(totalPaise),
    splits,
    description,
    category,
    date,
  });
  for (const split of expense.splits) {
    if (split.user.toString() !== paidBy._id.toString()) {
      await respondToExpenseSplit({
        userId: split.user,
        expenseId: expense._id,
        status: "accepted",
      });
    }
  }
  return expense;
};

export const seed = async () => {
  const password = await bcrypt.hash(DEMO_PASSWORD, 10);
  const [alice, bob, cara, dev, leftDemo] = await User.create([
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
    {
      name: "Former Demo",
      username: "former_demo",
      email: "former.demo@example.test",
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

  const group = await createGroup(alice._id, {
    name: "SplitLog Demo",
    description: "Local demo data only",
  });
  for (const member of [bob, cara, dev, leftDemo]) {
    await addMember(alice._id, group._id, member.username);
  }

  await createAndAcceptGroupExpense({
    paidBy: alice,
    totalPaise: 10000,
    participants: members,
    group,
    description: "Dinner (100 / 3)",
  });

  await createDirectGroupDebt({
    paidBy: alice,
    debtor: bob,
    group,
    amountPaise: 10000,
    description: "Settle-up graph: Alice paid for Bob",
  });
  await createDirectGroupDebt({
    paidBy: bob,
    debtor: cara,
    group,
    amountPaise: 7000,
    description: "Settle-up graph: Bob paid for Cara",
  });
  await createDirectGroupDebt({
    paidBy: cara,
    debtor: dev,
    group,
    amountPaise: 5000,
    description: "Settle-up graph: Cara paid for Dev",
  });
  await createDirectGroupDebt({
    paidBy: dev,
    debtor: alice,
    group,
    amountPaise: 3000,
    description: "Settle-up graph: Dev paid for Alice",
  });
  await createDirectGroupDebt({
    paidBy: leftDemo,
    debtor: dev,
    group,
    amountPaise: 2000,
    description: "Settle-up graph: Former member paid for Dev",
  });
  await createDirectGroupDebt({
    paidBy: alice,
    debtor: leftDemo,
    group,
    amountPaise: 1500,
    description: "Settle-up graph: Alice paid for Former member",
  });
  await removeMember(
    alice._id,
    group._id,
    leftDemo._id,
    "Seeded former member with an outstanding balance",
  );

  await createAndAcceptPersonalExpense({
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

  const partialExpense = await createAndAcceptPersonalExpense({
    paidBy: alice,
    totalPaise: 1200,
    participants: [alice, bob],
    description: "Partial settlement example",
    strategy: "exact",
    inputs: {
      [alice._id.toString()]: 0,
      [bob._id.toString()]: 1200,
    },
  });
  const partialSettlement = await initiateSettlement({
    from: bob._id,
    friendId: alice._id,
    amount: 5,
    clientRequestId: "demo-partial-settlement",
  });
  await approveSettlement({
    userId: alice._id,
    settlementId: partialSettlement._id,
  });

  const analyticsCategories = ["food", "travel", "rent", "shopping", "other"];
  const analyticsStart = Date.now();
  for (let index = 0; index < 32; index += 1) {
    const daysAgo = Math.round((index * 89) / 31);
    await createAndAcceptPersonalExpense({
      paidBy: alice,
      totalPaise: 1750 + ((index * 137) % 6400),
      participants: [alice, bob],
      description: [
        "Market groceries",
        "City bus pass",
        "Monthly utilities",
        "Home supplies",
        "Coffee and snacks",
      ][index % 5],
      category: analyticsCategories[index % analyticsCategories.length],
      date: new Date(analyticsStart - daysAgo * 24 * 60 * 60 * 1000),
    });
  }

  await createAndAcceptGroupExpense({
    paidBy: cara,
    totalPaise: 3000,
    participants: members,
    group,
    description: "Lunch",
    category: "food",
  });

  await createAndAcceptGroupExpense({
    paidBy: alice,
    totalPaise: 6000,
    participants: [alice, dev],
    group,
    description: "Former member outstanding balance",
    strategy: "equal",
  });
  await removeMember(
    alice._id,
    group._id,
    dev._id,
    "Seeded former member with outstanding balance",
  );

  const editedExpense = await createPersonalExpense({
    paidBy: alice._id,
    totalAmount: 16,
    splits: [
      { user: alice._id, amount: 8 },
      { user: bob._id, amount: 8 },
    ],
    description: "Before edit",
    category: "other",
  });
  await updateExpense({
    userId: alice._id,
    expenseId: editedExpense._id,
    totalAmount: 16,
    splits: [
      { user: alice._id, amount: 8 },
      { user: bob._id, amount: 8 },
    ],
    description: "Seeded edit history",
    location: "",
    category: "other",
    date: editedExpense.date,
  });

  const deletedExpense = await createPersonalExpense({
    paidBy: alice._id,
    totalAmount: 20,
    splits: [
      { user: alice._id, amount: 10 },
      { user: cara._id, amount: 10 },
    ],
    description: "Seeded delete history",
    category: "other",
  });
  await removeExpense({ userId: alice._id, expenseId: deletedExpense._id });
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

  const safety = checkDatabaseSafety({
    uri: process.env.MONGO_URI,
    nodeEnv: process.env.NODE_ENV,
    allowDefaultDb: process.env.ALLOW_DEFAULT_DB === "true",
    allowProdDbInDev: process.env.ALLOW_PROD_DB_IN_DEV === "true",
  });
  if (safety.warning) {
    console.warn(safety.warning);
  }
  if (!safety.allowed) {
    throw new Error(safety.message);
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
      if (model === ExpenseRevision) {
        await model.collection.deleteMany({});
      } else {
        await model.deleteMany({});
      }
    }
    await seed();
    console.log("Collection counts after seed:", await getCollectionCounts());
    console.log(`Demo-only password for all seeded users: ${DEMO_PASSWORD}`);
  } finally {
    await mongoose.disconnect();
  }
};

if (
  process.argv[1]
  && import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  run().catch((error) => {
    console.error("Reset-and-seed failed:", error.message);
    process.exitCode = 1;
  });
}
