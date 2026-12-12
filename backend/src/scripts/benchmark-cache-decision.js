import mongoose from "mongoose";
import { performance } from "node:perf_hooks";
import { clearDatabase, startInMemoryMongo, stopInMemoryMongo } from "../test/integration/mongo.js";
import Expense from "../models/Expense.model.js";
import Friendship from "../models/Friendship.model.js";
import Group from "../models/Group.model.js";
import Settlement from "../models/Settlement.model.js";
import User from "../models/User.model.js";
import { activeExpenseFilter } from "../utils/expenseRevisions.js";
import { calculateNetBalances } from "../utils/balanceUtils.js";
import {
  buildAnalyticsExpensePipeline,
  fetchAnalytics,
} from "../modules/dashboard/analytics.service.js";
import {
  parseAnalyticsQuery,
  shiftAnalyticsDateKey,
} from "../modules/dashboard/analytics.validators.js";

const REPLICASET_BINARY_VERSION = process.env.MONGOMS_VERSION || "7.0.14";
const READ_RUNS = 30;
const WARMUP_RUNS = 5;
const PROFILE_RUNS = 10;
const args = process.argv.slice(2);
const focusArg = args.find((arg) => arg.startsWith("--focus="));
const focusOperations = focusArg
  ? new Set(focusArg.slice("--focus=".length).split(","))
  : null;
const repeatArg = args.find((arg) => arg.startsWith("--repeat="));
const repeatCount = repeatArg ? Number(repeatArg.slice("--repeat=".length)) : 1;
const profileFriendBalances = args.includes("--profile-friend-balances");
if (!Number.isInteger(repeatCount) || repeatCount < 1) {
  throw new Error("--repeat must be a positive integer.");
}
const DATASETS = [
  {
    name: "large",
    friendCount: 3,
    activePersonalExpenses: 10_000,
    tombstonedPersonalExpenses: 100,
    activeGroupExpenses: 500,
    tombstonedGroupExpenses: 10,
  },
  {
    name: "typical",
    friendCount: 8,
    activePersonalExpenses: 300,
    tombstonedPersonalExpenses: 5,
    activeGroupExpenses: 0,
    tombstonedGroupExpenses: 0,
  },
];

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

const collectPlanStages = (value, stages = new Set()) => {
  if (!value || typeof value !== "object") return stages;
  if (typeof value.stage === "string") stages.add(value.stage);
  Object.values(value).forEach((child) => collectPlanStages(child, stages));
  return stages;
};

const explainQuery = async (query) => {
  const explanation = await query.explain("executionStats");
  return {
    winningPlanStages: [...collectPlanStages(
      explanation.queryPlanner?.winningPlan,
    )],
    nReturned: explanation.executionStats?.nReturned,
    totalDocsExamined: explanation.executionStats?.totalDocsExamined,
    totalKeysExamined: explanation.executionStats?.totalKeysExamined,
    executionTimeMillis: explanation.executionStats?.executionTimeMillis,
  };
};

const explainReadQueries = async ({ owner, friend }) => {
  const me = owner._id.toString();
  const friendId = friend._id.toString();
  const personalExpenseFilter = activeExpenseFilter({
    $or: [
      { paidBy: me },
      { splits: { $elemMatch: { user: me } } },
    ],
  });
  const analyticsTo = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const analyticsFrom = shiftAnalyticsDateKey(analyticsTo, -364);
  const analyticsQuery = parseAnalyticsQuery({
    from: analyticsFrom,
    to: analyticsTo,
    tz: "Asia/Kolkata",
  });
  const analyticsPipeline = buildAnalyticsExpensePipeline({
    userId: me,
    dateFrom: new Date(`${shiftAnalyticsDateKey(analyticsFrom, -364)}T00:00:00.000Z`),
    dateTo: new Date(`${shiftAnalyticsDateKey(analyticsTo, 1)}T00:00:00.000Z`),
  });
  const analyticsExplanation = await Expense.aggregate(analyticsPipeline)
    .explain("executionStats");
  return {
    personalExpenses: await explainQuery(Expense.find(personalExpenseFilter)),
    acceptedSettlements: await explainQuery(Settlement.find({
      status: "accepted",
      $or: [{ from: me }, { to: me }],
    })),
    friendships: await explainQuery(Friendship.find({
      $or: [{ user1: me }, { user2: me }],
    })),
    pairExpenses: await explainQuery(Expense.find(activeExpenseFilter({
      $or: [
        { paidBy: me, "splits.user": friendId },
        { paidBy: friendId, "splits.user": me },
      ],
    }))),
    analytics12Months: {
      range: { from: analyticsQuery.from, to: analyticsQuery.to },
      winningPlanStages: [...collectPlanStages(
        analyticsExplanation.queryPlanner?.winningPlan,
      )],
      nReturned: analyticsExplanation.executionStats?.nReturned,
      totalDocsExamined: analyticsExplanation.executionStats?.totalDocsExamined,
      totalKeysExamined: analyticsExplanation.executionStats?.totalKeysExamined,
      executionTimeMillis: analyticsExplanation.executionStats?.executionTimeMillis,
    },
  };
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

const seedBenchmarkData = async (dataset) => {
  const suffix = Date.now().toString(36);
  const users = await User.insertMany([
    makeUser("BenchmarkOwner", suffix),
    ...Array.from({ length: dataset.friendCount }, (_, index) =>
      makeUser(`BenchmarkFriend${index}`, `${suffix}${index}`),
    ),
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
  for (let index = 0; index < dataset.activePersonalExpenses; index += 1) {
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
  for (let index = 0; index < dataset.tombstonedPersonalExpenses; index += 1) {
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

  const group = dataset.activeGroupExpenses > 0
    ? await Group.create({
        name: "Dashboard benchmark group",
        description: "Seeded for standalone dashboard performance measurements",
        createdBy: owner._id,
        members: [owner, friends[0], friends[1]].map((user) => ({
          user: user._id,
          status: "active",
          joinedAt: new Date(now),
          firstJoinedAt: new Date(now),
        })),
        isActive: true,
        balanceVersion: 0,
      })
    : null;
  const groupMembers = group ? [owner, friends[0], friends[1]] : [];
  const groupExpenses = [];
  for (let index = 0; index < dataset.activeGroupExpenses; index += 1) {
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

  for (let index = 0; index < dataset.tombstonedGroupExpenses; index += 1) {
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
  if (groupExpenses.length > 0) {
    await Expense.collection.insertMany(groupExpenses, { ordered: true });
  }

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
      ...dataset,
      acceptedFriendSettlements: friendSettlements.length,
      acceptedGroupSettlements: groupSettlements.length,
      allAmountsAreIntegerPaise: true,
      personalExpensesIncludeOwner: true,
      groupExpensesIncludeAllActiveMembers:
        dataset.activeGroupExpenses === 0 || group !== null,
    },
  };
};

const runController = (handler, req) => new Promise((resolve, reject) => {
  const res = {
    statusCode: 200,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      resolve(body);
      return this;
    },
  };
  handler(req, res, reject);
});

const measureReads = async ({ owner, friends, group }) => {
  const dashboard = await import("../modules/dashboard/dashboard.service.js");
  const nowInKolkata = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const defaultAnalyticsQuery = parseAnalyticsQuery({});
  const twelveMonthAnalyticsQuery = parseAnalyticsQuery({
    from: shiftAnalyticsDateKey(nowInKolkata, -364),
    to: nowInKolkata,
    tz: "Asia/Kolkata",
  });
  const { getLedger, getLedgerWithFriend } = await import("../controllers/ledger.controller.js");
  const operations = {
    fetchDashboardSummary: () => dashboard.fetchDashboardSummary({ userId: owner._id }),
    fetchFriendBalances: () => dashboard.fetchFriendBalances({ userId: owner._id }),
    fetchRecentTransactions: () => dashboard.fetchRecentTransactions({ userId: owner._id }),
    fetchDashboardAnalyticsDefault: () =>
      fetchAnalytics({ userId: owner._id, query: defaultAnalyticsQuery }),
    fetchDashboardAnalytics12Months: () =>
      fetchAnalytics({ userId: owner._id, query: twelveMonthAnalyticsQuery }),
    getLedger: () => runController(getLedger, { user: owner._id }),
    getLedgerWithFriend: () => runController(getLedgerWithFriend, {
      user: owner._id,
      params: { friendId: friends[0]._id.toString() },
    }),
  };
  if (group) {
    const groupService = await import("../modules/group/group.service.js");
    operations.calculateGroupBalances = () =>
      groupService.calculateGroupBalances(owner._id, group._id);
  }

  const selectedOperations = Object.entries(operations).filter(
    ([name]) => !focusOperations || focusOperations.has(name),
  );
  if (focusOperations && selectedOperations.length !== focusOperations.size) {
    const available = Object.keys(operations).join(", ");
    throw new Error(`Unknown focus operation. Available: ${available}`);
  }

  const results = {};
  for (const [name, operation] of selectedOperations) {
    results[name] = [];
    for (let repeat = 0; repeat < repeatCount; repeat += 1) {
      for (let index = 0; index < WARMUP_RUNS; index += 1) {
        await operation();
      }
      const timings = [];
      for (let index = 0; index < READ_RUNS; index += 1) {
        const start = performance.now();
        await operation();
        timings.push(performance.now() - start);
      }
      results[name].push(summarizeTimings(timings));
    }
  }
  return results;
};

const profileFriendBalanceStages = async ({ owner }) => {
  const me = owner._id.toString();
  const expenseFilter = activeExpenseFilter({
    $or: [
      { paidBy: owner._id },
      { splits: { $elemMatch: { user: owner._id } } },
    ],
  });
  const settlementFilter = {
    status: "accepted",
    $or: [{ from: owner._id }, { to: owner._id }],
  };
  const friendshipFilter = {
    $or: [{ user1: owner._id }, { user2: owner._id }],
  };

  const phases = {
    queryAndTransfer: [],
    hydration: [],
    calculation: [],
    endpointTotal: [],
  };
  for (let index = 0; index < PROFILE_RUNS; index += 1) {
    const queryStart = performance.now();
    const friendshipRecords = await Friendship.find(friendshipFilter)
      .select("user1 user2")
      .lean();
    const friendIds = friendshipRecords.map((friendship) =>
      (friendship.user1.toString() === me
        ? friendship.user2
        : friendship.user1).toString(),
    );
    const [profiles, expenses, settlements] = await Promise.all([
      User.find({ _id: { $in: friendIds } })
        .select("_id name username avatar")
        .lean(),
      Expense.find(expenseFilter)
        .select("_id paidBy splits.user splits.amountPaise splits.status")
        .lean(),
      Settlement.find(settlementFilter)
        .select("from to status amountPaise expenses allocations.expense allocations.amountPaise")
        .lean(),
    ]);
    phases.queryAndTransfer.push(performance.now() - queryStart);
    phases.hydration.push(0);

    const calculationStart = performance.now();
    const profileById = new Map(
      profiles.map((profile) => [profile._id.toString(), profile]),
    );
    const friendships = friendshipRecords.map((friendship) => {
      const resolveMember = (memberId) =>
        memberId.toString() === me
          ? { _id: owner._id }
          : profileById.get(memberId.toString());
      return {
        user1: resolveMember(friendship.user1),
        user2: resolveMember(friendship.user2),
      };
    });
    calculateNetBalances(me, friendships, expenses, settlements);
    phases.calculation.push(performance.now() - calculationStart);
  }

  const dashboard = await import("../modules/dashboard/dashboard.service.js");
  for (let index = 0; index < PROFILE_RUNS; index += 1) {
    const start = performance.now();
    await dashboard.fetchFriendBalances({ userId: owner._id });
    phases.endpointTotal.push(performance.now() - start);
  }

  return Object.fromEntries(
    Object.entries(phases).map(([name, timings]) => [
      name,
      summarizeTimings(timings),
    ]),
  );
};

const main = async () => {
  const startupStart = performance.now();
  await startInMemoryMongo();
  const mongoStartupMs = Number((performance.now() - startupStart).toFixed(2));

  try {
    const datasets = {};
    const explainOnly = args.includes("--explain-only");
    for (const dataset of DATASETS) {
      await clearDatabase();
      const seedStart = performance.now();
      const { owner, friends, group, seedShape } =
        await seedBenchmarkData(dataset);
      const seedMs = Number((performance.now() - seedStart).toFixed(2));
      if (explainOnly) {
        datasets[dataset.name] = {
          seedShape,
          seedMs,
          queryPlans: await explainReadQueries({ owner, friend: friends[0] }),
        };
        break;
      }
      if (profileFriendBalances && dataset.name !== "large") continue;
      const benchmarkStart = performance.now();
      const reads = await measureReads({ owner, friends, group });
      datasets[dataset.name] = {
        seedShape,
        seedMs,
        readRunsPerOperation: READ_RUNS,
        warmupRunsPerOperation: WARMUP_RUNS,
        benchmarkMs: Number((performance.now() - benchmarkStart).toFixed(2)),
        reads,
        ...(profileFriendBalances
          ? {
              friendBalanceProfile: await profileFriendBalanceStages({ owner }),
            }
          : {}),
      };
    }

    console.log(JSON.stringify({
      mongo: {
        replicaSetMode: true,
        nodes: 1,
        binaryVersion: REPLICASET_BINARY_VERSION,
        startupMs: mongoStartupMs,
      },
      datasets,
    }, null, 2));
  } finally {
    await stopInMemoryMongo();
  }
};

main().catch((error) => {
  console.error("Dashboard read benchmark failed:", error);
  process.exitCode = 1;
});
