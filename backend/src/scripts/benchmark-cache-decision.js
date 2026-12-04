import mongoose from "mongoose";
import { performance } from "node:perf_hooks";
import { clearDatabase, startInMemoryMongo, stopInMemoryMongo } from "../test/integration/mongo.js";
import Expense from "../models/Expense.model.js";
import Friendship from "../models/Friendship.model.js";
import Group from "../models/Group.model.js";
import Settlement from "../models/Settlement.model.js";
import User from "../models/User.model.js";

const REPLICASET_BINARY_VERSION = process.env.MONGOMS_VERSION || "7.0.14";
const ACTIVE_PERSONAL_EXPENSES = 10_000;
const TOMBSTONED_PERSONAL_EXPENSES = 100;
const ACTIVE_GROUP_EXPENSES = 500;
const TOMBSTONED_GROUP_EXPENSES = 10;
const READ_RUNS = 30;
const WARMUP_RUNS = 5;
const WRITE_RUNS = 200;
const CONCURRENT_PAIRS = 20;

const makeUser = (label, suffix) => ({
  name: label,
  username: `${label.toLowerCase().replace(/[^a-z0-9]/g, "")}${suffix}`.slice(0, 30),
  email: `${label.toLowerCase().replace(/[^a-z0-9]/g, "")}${suffix}@example.test`,
  password: "benchmark-password",
  isVerified: true,
});

const percentile = (sortedValues, fraction) =>
  sortedValues[Math.max(0, Math.ceil(sortedValues.length * fraction) - 1)];

const summarizeTimings = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return {
    p50Ms: Number(percentile(sorted, 0.5).toFixed(2)),
    p95Ms: Number(percentile(sorted, 0.95).toFixed(2)),
    meanMs: Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(2)),
    totalMs: Number(values.reduce((sum, value) => sum + value, 0).toFixed(2)),
  };
};

const timeCalls = async (count, callback) => {
  const timings = [];
  for (let index = 0; index < count; index += 1) {
    const start = performance.now();
    await callback(index);
    timings.push(performance.now() - start);
  }
  return summarizeTimings(timings);
};

const activeExpenseDocument = ({
  paidBy,
  group = null,
  splits,
  totalPaise,
  date,
  description,
  deletedAt = null,
}) => ({
  _id: new mongoose.Types.ObjectId(),
  paidBy,
  totalPaise,
  currency: "INR",
  settlementLockVersion: 0,
  deletedAt,
  deletedBy: deletedAt ? paidBy : null,
  deleteReason: deletedAt ? "Benchmark tombstone" : null,
  revisionCount: 0,
  splits,
  description,
  date,
  category: "other",
  group,
  createdAt: date,
  updatedAt: date,
});

const makeAcceptedSplit = (user, amountPaise) => ({
  user,
  amountPaise,
  status: "accepted",
});

const seedBenchmarkData = async () => {
  const suffix = Date.now().toString(36);
  const users = await User.insertMany([
    makeUser("BenchmarkOwner", suffix),
    makeUser("BenchmarkFriendA", `${suffix}a`),
    makeUser("BenchmarkFriendB", `${suffix}b`),
    makeUser("BenchmarkFriendC", `${suffix}c`),
  ]);
  const [owner, ...friends] = users;

  await Friendship.insertMany(
    friends.map((friend) => ({
      user1: owner._id,
      user2: friend._id,
    })),
  );

  const now = Date.now();
  const personalExpenses = [];
  const ownerPaidExpenses = [];
  for (let index = 0; index < ACTIVE_PERSONAL_EXPENSES; index += 1) {
    const isOwnerPayer = index % 3 === 0;
    const friend = friends[Math.floor(index / 3) % friends.length];
    const payer = isOwnerPayer ? owner : friend;
    const totalPaise = 1001 + (index % 4000);
    const friendSharePaise = Math.floor(totalPaise / 2);
    const payerSharePaise = totalPaise - friendSharePaise;
    const date = new Date(now - (index % 365) * 24 * 60 * 60 * 1000);
    const expense = activeExpenseDocument({
      paidBy: payer._id,
      splits: [
        makeAcceptedSplit(payer._id, payerSharePaise),
        makeAcceptedSplit(isOwnerPayer ? friend._id : owner._id, friendSharePaise),
      ],
      totalPaise,
      date,
      description: `Personal benchmark expense ${index}`,
    });
    personalExpenses.push(expense);
    if (isOwnerPayer) {
      ownerPaidExpenses.push({ expense, friend });
    }
  }

  const tombstoneDate = new Date(now);
  for (let index = 0; index < TOMBSTONED_PERSONAL_EXPENSES; index += 1) {
    const friend = friends[index % friends.length];
    const payer = index % 2 === 0 ? owner : friend;
    const totalPaise = 1801 + index;
    const friendSharePaise = Math.floor(totalPaise / 2);
    personalExpenses.push(
      activeExpenseDocument({
        paidBy: payer._id,
        splits: [
          makeAcceptedSplit(payer._id, totalPaise - friendSharePaise),
          makeAcceptedSplit(payer._id.equals(owner._id) ? friend._id : owner._id, friendSharePaise),
        ],
        totalPaise,
        date: new Date(now - index * 24 * 60 * 60 * 1000),
        description: `Tombstoned personal benchmark expense ${index}`,
        deletedAt: tombstoneDate,
      }),
    );
  }
  await Expense.collection.insertMany(personalExpenses, { ordered: true });

  const group = await Group.create({
    name: "Cache benchmark group",
    description: "Seeded for standalone cache performance measurements",
    createdBy: owner._id,
    members: [owner, friends[0], friends[1]].map((user) => ({
      user: user._id,
      status: "active",
      joinedAt: new Date(now),
      firstJoinedAt: new Date(now),
    })),
    isActive: true,
    balanceVersion: 0,
  });
  const groupMembers = [owner, friends[0], friends[1]];
  const groupExpenses = [];
  for (let index = 0; index < ACTIVE_GROUP_EXPENSES; index += 1) {
    const payerIndex = index % groupMembers.length;
    const payer = groupMembers[payerIndex];
    const totalPaise = 1501 + (index % 2000);
    const baseShare = Math.floor(totalPaise / groupMembers.length);
    const remainder = totalPaise - baseShare * groupMembers.length;
    const splits = groupMembers.map((member, memberIndex) =>
      makeAcceptedSplit(
        member._id,
        baseShare + (memberIndex === payerIndex ? remainder : 0),
      ),
    );
    const date = new Date(now - (index % 365) * 24 * 60 * 60 * 1000);
    groupExpenses.push(
      activeExpenseDocument({
        paidBy: payer._id,
        group: group._id,
        splits,
        totalPaise,
        date,
        description: `Group benchmark expense ${index}`,
      }),
    );
  }

  for (let index = 0; index < TOMBSTONED_GROUP_EXPENSES; index += 1) {
    const payer = groupMembers[index % groupMembers.length];
    const totalPaise = 2101 + index;
    const baseShare = Math.floor(totalPaise / groupMembers.length);
    groupExpenses.push(
      activeExpenseDocument({
        paidBy: payer._id,
        group: group._id,
        splits: groupMembers.map((member, memberIndex) =>
          makeAcceptedSplit(
            member._id,
            baseShare + (memberIndex === 0 ? totalPaise % groupMembers.length : 0),
          ),
        ),
        totalPaise,
        date: new Date(now - index * 24 * 60 * 60 * 1000),
        description: `Tombstoned group benchmark expense ${index}`,
        deletedAt: tombstoneDate,
      }),
    );
  }
  await Expense.collection.insertMany(groupExpenses, { ordered: true });

  const friendSettlements = ownerPaidExpenses.slice(0, 100).map(({ expense, friend }, index) => ({
    from: friend._id,
    to: owner._id,
    amountPaise: Math.min(500, expense.splits[1].amountPaise),
    currency: "INR",
    status: "accepted",
    expenses: [expense._id],
    allocations: [
      {
        expense: expense._id,
        amountPaise: Math.min(500, expense.splits[1].amountPaise),
      },
    ],
    createdAt: new Date(now - index * 60_000),
    updatedAt: new Date(now - index * 60_000),
  }));
  const groupSettlements = groupExpenses.slice(0, 20).map((expense, index) => ({
    from: friends[index % 2]._id,
    to: owner._id,
    amountPaise: 100,
    currency: "INR",
    status: "accepted",
    group: group._id,
    expenses: [expense._id],
    allocations: [{ expense: expense._id, amountPaise: 100 }],
    createdAt: new Date(now - index * 60_000),
    updatedAt: new Date(now - index * 60_000),
  }));
  await Settlement.insertMany([...friendSettlements, ...groupSettlements]);

  return {
    owner,
    friends,
    group,
    seedShape: {
      users: users.length,
      friendRelationships: friends.length,
      activePersonalExpenses: ACTIVE_PERSONAL_EXPENSES,
      tombstonedPersonalExpenses: TOMBSTONED_PERSONAL_EXPENSES,
      activeGroupExpenses: ACTIVE_GROUP_EXPENSES,
      tombstonedGroupExpenses: TOMBSTONED_GROUP_EXPENSES,
      acceptedFriendSettlements: friendSettlements.length,
      acceptedGroupSettlements: groupSettlements.length,
      allAmountsAreIntegerPaise: true,
      personalExpensesIncludeOwner: true,
      groupExpensesIncludeAllActiveMembers: true,
    },
  };
};

const measureReads = async ({ owner, group }) => {
  delete process.env.REDIS_URL;
  const { default: redisClient } = await import("../config/redis.js");
  if (redisClient.isReady) {
    throw new Error("Cache benchmark requires Redis to remain disconnected.");
  }

  const dashboard = await import("../modules/dashboard/dashboard.service.js");
  const groupService = await import("../modules/group/group.service.js");
  const operations = {
    fetchDashboardSummary: () => dashboard.fetchDashboardSummary({ userId: owner._id }),
    fetchFriendBalances: () => dashboard.fetchFriendBalances({ userId: owner._id }),
    fetchRecentTransactions: () => dashboard.fetchRecentTransactions({ userId: owner._id }),
    calculateGroupBalances: () => groupService.calculateGroupBalances(owner._id, group._id),
  };

  const originalLog = console.log;
  console.log = (...args) => {
    if (typeof args[0] === "string" && args[0].startsWith("[Dashboard Cache]")) return;
    originalLog(...args);
  };
  try {
    const results = {};
    for (const [name, operation] of Object.entries(operations)) {
      for (let index = 0; index < WARMUP_RUNS; index += 1) {
        await operation();
      }
      if (redisClient.isReady) {
        throw new Error("Redis connected during cache-disabled warm-up.");
      }
      const timings = [];
      for (let index = 0; index < READ_RUNS; index += 1) {
        const start = performance.now();
        await operation();
        timings.push(performance.now() - start);
      }
      results[name] = summarizeTimings(timings);
    }
    return results;
  } finally {
    console.log = originalLog;
  }
};

const measureWrites = async ({ owner, friends, group }) => {
  const { createExpense } = await import("../modules/expenses/expense.service.js");
  const { createGroupExpense } = await import("../modules/group/group.service.js");
  const originalInfo = console.info;
  console.info = (...args) => {
    if (typeof args[0] === "string" && args[0].startsWith("[Group Balance Cache]")) return;
    originalInfo(...args);
  };

  const writeMode = async (withVersionWrites) => {
    const originalUserUpdateMany = User.updateMany;
    const originalGroupUpdateOne = Group.updateOne;
    if (!withVersionWrites) {
      User.updateMany = async () => ({ acknowledged: true, matchedCount: 1, modifiedCount: 0 });
      Group.updateOne = async () => ({ acknowledged: true, matchedCount: 1, modifiedCount: 0 });
    }

    try {
      const personal = await timeCalls(WRITE_RUNS, (index) =>
        createExpense({
          paidBy: owner._id,
          totalAmount: "12.34",
          splits: [
            { user: owner._id, amount: "6.17" },
            { user: friends[0]._id, amount: "6.17" },
          ],
          description: `Cache benchmark personal write ${withVersionWrites ? "with" : "without"} versions ${index}`,
          clientRequestId: `benchmark-personal-${withVersionWrites ? "with" : "without"}-${index}`,
        }),
      );
      const groupWrites = await timeCalls(WRITE_RUNS, (index) =>
        createGroupExpense(owner._id, group._id, {
          totalAmount: "15.01",
          description: `Cache benchmark group write ${withVersionWrites ? "with" : "without"} versions ${index}`,
          category: "other",
          splits: [
            { user: owner._id, amount: "5.01" },
            { user: friends[0]._id, amount: "5.00" },
            { user: friends[1]._id, amount: "5.00" },
          ],
          clientRequestId: `benchmark-group-${withVersionWrites ? "with" : "without"}-${index}`,
        }),
      );
      return { createExpense: personal, createGroupExpense: groupWrites };
    } finally {
      User.updateMany = originalUserUpdateMany;
      Group.updateOne = originalGroupUpdateOne;
    }
  };

  try {
    const withVersionWrites = await writeMode(true);
    const withoutVersionWrites = await writeMode(false);
    return {
      iterationsPerOperationAndMode: WRITE_RUNS,
      withVersionWrites,
      withoutVersionWrites,
      withoutModeNote: "Version update writes were stubbed at the Mongoose model boundary; real service/transaction paths otherwise ran. Group version reads remained in the comparison.",
    };
  } finally {
    console.info = originalInfo;
  }
};

const measureConcurrentCreates = async ({ owner, friends }) => {
  const { createExpense } = await import("../modules/expenses/expense.service.js");
  const originalStartSession = mongoose.startSession;
  let transactionCount = 0;
  let callbackAttempts = 0;

  mongoose.startSession = async function (...args) {
    const session = await originalStartSession.apply(this, args);
    const originalWithTransaction = session.withTransaction.bind(session);
    session.withTransaction = (callback, options) => {
      transactionCount += 1;
      return originalWithTransaction(
        async (...callbackArgs) => {
          callbackAttempts += 1;
          return callback(...callbackArgs);
        },
        options,
      );
    };
    return session;
  };

  let succeeded = 0;
  let failed = 0;
  let transientFailures = 0;
  try {
    for (let pair = 0; pair < CONCURRENT_PAIRS; pair += 1) {
      const results = await Promise.allSettled(
        [0, 1].map((side) =>
          createExpense({
            paidBy: owner._id,
            totalAmount: "10.00",
            splits: [
              { user: owner._id, amount: "5.00" },
              { user: friends[0]._id, amount: "5.00" },
            ],
            description: `Cache benchmark concurrent pair ${pair}, operation ${side}`,
            clientRequestId: `benchmark-concurrent-${pair}-${side}`,
          }),
        ),
      );
      for (const result of results) {
        if (result.status === "fulfilled") {
          succeeded += 1;
        } else {
          failed += 1;
          const error = result.reason;
          if (
            error?.hasErrorLabel?.("TransientTransactionError")
            || error?.errorLabels?.includes("TransientTransactionError")
            || error?.code === 112
            || error?.code === 251
          ) {
            transientFailures += 1;
          }
        }
      }
    }
  } finally {
    mongoose.startSession = originalStartSession;
  }

  return {
    pairs: CONCURRENT_PAIRS,
    successfulCalls: succeeded,
    failedCalls: failed,
    transactionCount,
    transactionCallbackAttempts: callbackAttempts,
    transactionCallbackRetries: Math.max(0, callbackAttempts - transactionCount),
    terminalTransientTransactionFailures: transientFailures,
  };
};

const main = async () => {
  const startupStart = performance.now();
  await startInMemoryMongo();
  const mongoStartupMs = Number((performance.now() - startupStart).toFixed(2));

  try {
    await clearDatabase();
    const { owner, friends, group, seedShape } = await seedBenchmarkData();
    const reads = await measureReads({ owner, group });
    const writes = await measureWrites({ owner, friends, group });
    const concurrentCreates = await measureConcurrentCreates({ owner, friends });

    console.log(JSON.stringify({
      mongo: {
        replicaSetMode: true,
        nodes: 1,
        binaryVersion: REPLICASET_BINARY_VERSION,
        startupMs: mongoStartupMs,
      },
      cache: {
        connected: false,
        decisionGateP95Ms: 300,
      },
      seedShape,
      readRunsPerOperation: READ_RUNS,
      warmupRunsPerOperation: WARMUP_RUNS,
      reads,
      writes,
      concurrentCreates,
    }, null, 2));
  } finally {
    await stopInMemoryMongo();
  }
};

main().catch((error) => {
  console.error("Cache decision benchmark failed:", error);
  process.exitCode = 1;
});
