import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";
import {
  calculateDashboardSummary,
  calculateNetBalances,
  signedRupeesToPaise,
} from "../../utils/balanceUtils.js";
import { fetchDashboardSummary, fetchFriendBalances, fetchRecentTransactions } from "./dashboard.service.js";
import { getLedger } from "../../controllers/ledger.controller.js";
import {
  referenceBuildRecentTransactions,
  referenceCalculateDashboardSummary,
  referenceCalculateNetBalances,
} from "../../test/helpers/dashboardAlgorithms.reference.js";

const mocks = vi.hoisted(() => ({
  expenseFind: vi.fn(),
  friendshipFind: vi.fn(),
  settlementFind: vi.fn(),
  userFind: vi.fn(),
}));

vi.mock("../../models/Expense.model.js", () => ({
  default: { find: mocks.expenseFind },
}));
vi.mock("../../models/Friendship.model.js", () => ({
  default: { find: mocks.friendshipFind },
}));
vi.mock("../../models/Settlement.model.js", () => ({
  default: { find: mocks.settlementFind },
}));
vi.mock("../../models/User.model.js", () => ({
  default: { find: mocks.userFind },
}));

const idFor = (index) => index.toString(16).padStart(24, "0");
const idOf = (value) => (value?._id ?? value).toString();
const querySelections = [];
const queryPopulateCalls = [];
const queryLeanCalls = [];

const makeFixture = (friendCount, expenseSpecs, settlementSpecs) => {
  const people = Array.from({ length: friendCount + 1 }, (_, index) => ({
    _id: idFor(index + 1),
    name: index === 0 ? "Owner" : `Friend ${index}`,
    username: `friend${index}`,
    avatar: { url: "", publicId: "" },
  }));
  const owner = people[0];
  const allExpenses = expenseSpecs.map((spec, index) => {
    const payer = people[spec.payerIndex];
    const isSelfExpense = spec.isSelfExpense && spec.payerIndex === 0;
    const other = people[spec.payerIndex === 0 ? spec.friendIndex : 0];
    const targetShare = spec.targetShare % (spec.totalPaise + 1);
    const splits = isSelfExpense
      ? [{ user: owner, amountPaise: spec.totalPaise, status: "accepted" }]
      : [
          {
            user: payer,
            amountPaise: spec.totalPaise - targetShare,
            status: "accepted",
          },
          {
            user: other,
            amountPaise: targetShare,
            status: spec.splitStatus,
          },
        ];
    const date = new Date(Date.now() - spec.daysAgo * 86_400_000);
    return {
      _id: idFor(100 + index),
      paidBy: payer,
      totalPaise: spec.totalPaise,
      currency: "INR",
      splits,
      description: `Expense ${index}`,
      category: spec.category,
      date,
      createdAt: date,
      deletedAt: spec.deleted ? new Date(date.getTime() + 1) : null,
    };
  });
  const settlements = settlementSpecs.map((spec, index) => {
    const expense = allExpenses[spec.expenseIndex];
    const from = people[spec.fromIndex];
    const to = people[(spec.fromIndex + 1 + spec.toOffset) % people.length];
    return {
      _id: idFor(10_000 + index),
      from,
      to,
      amountPaise: spec.amountPaise,
      currency: "INR",
      status: spec.status,
      expenses: [expense._id],
      allocations: spec.legacy
        ? []
        : [{ expense: expense._id, amountPaise: spec.allocationPaise }],
      createdAt: new Date(Date.now() - spec.daysAgo * 86_400_000),
      updatedAt: new Date(Date.now() - spec.daysAgo * 86_400_000),
    };
  });
  const activeExpenses = allExpenses.filter((expense) => expense.deletedAt === null);
  const acceptedSettlements = settlements.filter(
    (settlement) => settlement.status === "accepted",
  );
  const relevantSettlements = acceptedSettlements.filter(
    (settlement) => idOf(settlement.from) === idOf(owner)
      || idOf(settlement.to) === idOf(owner),
  );
  const friendships = people.slice(1).map((friend) => ({
    user1: owner,
    user2: friend,
  }));
  return {
    people,
    owner,
    allExpenses,
    activeExpenses,
    friendships,
    settlements,
    acceptedSettlements,
    relevantSettlements,
  };
};

const queryFor = (resolveResult) => {
  const query = {
    populate: vi.fn((...args) => {
      queryPopulateCalls.push(args);
      return query;
    }),
    sort: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    select: vi.fn((...args) => {
      querySelections.push(args);
      return query;
    }),
    lean: vi.fn((...args) => {
      queryLeanCalls.push(args);
      return query;
    }),
    then: (resolve, reject) => Promise.resolve(resolveResult()).then(resolve, reject),
  };
  return query;
};

const installFixture = (fixture) => {
  mocks.expenseFind.mockImplementation(() =>
    queryFor(() => fixture.activeExpenses),
  );
  mocks.friendshipFind.mockImplementation(() =>
    queryFor(() => fixture.friendships),
  );
  mocks.userFind.mockImplementation((filter) =>
    queryFor(() => {
      const requestedIds = new Set(filter._id.$in.map(idOf));
      return fixture.people.filter((person) => requestedIds.has(idOf(person)));
    }),
  );
  mocks.settlementFind.mockImplementation(() =>
    queryFor(() => fixture.relevantSettlements),
  );
};

const invokeController = (handler, req) => new Promise((resolve, reject) => {
  const res = {
    status: vi.fn().mockReturnThis(),
    json: resolve,
  };
  handler(req, res, reject);
});

const expenseArbitrary = (friendCount) => fc.record({
  payerIndex: fc.integer({ min: 0, max: friendCount }),
  friendIndex: fc.integer({ min: 1, max: friendCount }),
  totalPaise: fc.integer({ min: 1, max: 100_000 }),
  targetShare: fc.integer({ min: 0, max: 100_000 }),
  splitStatus: fc.constantFrom("accepted", "pending", "rejected"),
  isSelfExpense: fc.boolean(),
  deleted: fc.boolean(),
  daysAgo: fc.integer({ min: 0, max: 180 }),
  category: fc.constantFrom("food", "travel", "rent", "shopping", "other"),
});

const generatedFixture = fc.integer({ min: 1, max: 6 }).chain((friendCount) =>
  fc.array(expenseArbitrary(friendCount), { minLength: 0, maxLength: 60 })
    .chain((expenseSpecs) => {
      const settlementArbitrary = expenseSpecs.length === 0
        ? fc.constant([])
        : fc.array(
            fc.record({
              expenseIndex: fc.integer({
                min: 0,
                max: expenseSpecs.length - 1,
              }),
              fromIndex: fc.integer({ min: 0, max: friendCount }),
              toOffset: fc.integer({ min: 0, max: friendCount - 1 }),
              amountPaise: fc.integer({ min: 0, max: 100_000 }),
              allocationPaise: fc.integer({ min: 0, max: 100_000 }),
              status: fc.constantFrom("accepted", "pending", "rejected"),
              legacy: fc.boolean(),
              daysAgo: fc.integer({ min: 0, max: 180 }),
            }),
            { minLength: 0, maxLength: 60 },
          );
      return settlementArbitrary.map((settlementSpecs) =>
        makeFixture(friendCount, expenseSpecs, settlementSpecs),
      );
    }),
);

const handFixtures = [
  makeFixture(
    2,
    [
      {
        payerIndex: 0,
        friendIndex: 1,
        totalPaise: 1001,
        targetShare: 333,
        splitStatus: "accepted",
        isSelfExpense: false,
        deleted: false,
        daysAgo: 4,
        category: "food",
      },
      {
        payerIndex: 1,
        friendIndex: 2,
        totalPaise: 2505,
        targetShare: 1253,
        splitStatus: "accepted",
        isSelfExpense: false,
        deleted: false,
        daysAgo: 3,
        category: "travel",
      },
      {
        payerIndex: 0,
        friendIndex: 2,
        totalPaise: 4001,
        targetShare: 1999,
        splitStatus: "pending",
        isSelfExpense: false,
        deleted: false,
        daysAgo: 2,
        category: "rent",
      },
    ],
    [
      {
        expenseIndex: 0,
        fromIndex: 1,
        toOffset: 0,
        amountPaise: 111,
        allocationPaise: 111,
        status: "accepted",
        legacy: false,
        daysAgo: 1,
      },
      {
        expenseIndex: 1,
        fromIndex: 0,
        toOffset: 0,
        amountPaise: 250,
        allocationPaise: 250,
        status: "accepted",
        legacy: true,
        daysAgo: 0,
      },
    ],
  ),
  makeFixture(
    3,
    [
      {
        payerIndex: 0,
        friendIndex: 1,
        totalPaise: 99,
        targetShare: 49,
        splitStatus: "accepted",
        isSelfExpense: false,
        deleted: false,
        daysAgo: 30,
        category: "other",
      },
      {
        payerIndex: 2,
        friendIndex: 3,
        totalPaise: 707,
        targetShare: 353,
        splitStatus: "accepted",
        isSelfExpense: false,
        deleted: true,
        daysAgo: 5,
        category: "shopping",
      },
      {
        payerIndex: 0,
        friendIndex: 3,
        totalPaise: 1000,
        targetShare: 0,
        splitStatus: "accepted",
        isSelfExpense: true,
        deleted: false,
        daysAgo: 0,
        category: "food",
      },
    ],
    [
      {
        expenseIndex: 1,
        fromIndex: 0,
        toOffset: 0,
        amountPaise: 1000,
        allocationPaise: 1000,
        status: "accepted",
        legacy: false,
        daysAgo: 1,
      },
    ],
  ),
];

const monthStartForNow = () => {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), 1);
};

const expectedFriendBalances = (fixture) => {
  const ledger = referenceCalculateNetBalances(
    idOf(fixture.owner),
    fixture.friendships,
    fixture.activeExpenses,
    fixture.relevantSettlements,
  );
  const paiseMagnitude = (balance) => {
    const balancePaise = signedRupeesToPaise(balance);
    return Math.abs(balancePaise);
  };
  return ledger
    .map(({ friend, netBalance }) => ({
      id: friend._id,
      name: friend.name,
      username: friend.username,
      avatar: friend.avatar,
      balance: netBalance,
    }))
    .filter((balance) => balance.balance !== 0)
    .sort((left, right) =>
      paiseMagnitude(right.balance) - paiseMagnitude(left.balance),
    )
    .slice(0, 5);
};

beforeEach(() => {
  vi.clearAllMocks();
  querySelections.length = 0;
  queryPopulateCalls.length = 0;
  queryLeanCalls.length = 0;
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("dashboard algorithm reference oracle", () => {
  it.each(handFixtures)("matches the current algorithms for hand-made odd-paise ledgers", async (fixture) => {
    installFixture(fixture);
    const me = idOf(fixture.owner);
    const monthStart = monthStartForNow();

    expect(
      calculateNetBalances(
        me,
        fixture.friendships,
        fixture.activeExpenses,
        fixture.relevantSettlements,
      ),
    ).toEqual(
      referenceCalculateNetBalances(
        me,
        fixture.friendships,
        fixture.activeExpenses,
        fixture.relevantSettlements,
      ),
    );
    expect(
      calculateDashboardSummary(
        me,
        fixture.activeExpenses,
        fixture.relevantSettlements,
        monthStart,
      ),
    ).toEqual(
      referenceCalculateDashboardSummary(
        me,
        fixture.activeExpenses,
        fixture.relevantSettlements,
        monthStart,
      ),
    );
    await expect(fetchDashboardSummary({ userId: fixture.owner._id })).resolves.toEqual(
      referenceCalculateDashboardSummary(
        me,
        fixture.activeExpenses,
        fixture.relevantSettlements,
        monthStartForNow(),
      ),
    );
    await expect(fetchFriendBalances({ userId: fixture.owner._id })).resolves.toEqual(
      expectedFriendBalances(fixture),
    );
    await expect(
      invokeController(getLedger, { user: fixture.owner._id }),
    ).resolves.toEqual(
      referenceCalculateNetBalances(
        me,
        fixture.friendships,
        fixture.activeExpenses,
        fixture.relevantSettlements,
      ),
    );
    await expect(fetchRecentTransactions({ userId: fixture.owner._id })).resolves.toEqual(
      referenceBuildRecentTransactions(
        me,
        fixture.activeExpenses,
        fixture.relevantSettlements,
      ),
    );
  });

  it("matches the current algorithms for randomized ledgers with tombstones and settlements", async () => {
    await fc.assert(
      fc.property(generatedFixture, (fixture) => {
        const me = idOf(fixture.owner);
        const monthStart = monthStartForNow();
        expect(
          calculateNetBalances(
            me,
            fixture.friendships,
            fixture.activeExpenses,
            fixture.relevantSettlements,
          ),
        ).toEqual(
          referenceCalculateNetBalances(
            me,
            fixture.friendships,
            fixture.activeExpenses,
            fixture.relevantSettlements,
          ),
        );
        expect(
          calculateDashboardSummary(
            me,
            fixture.activeExpenses,
            fixture.relevantSettlements,
            monthStart,
          ),
        ).toEqual(
          referenceCalculateDashboardSummary(
            me,
            fixture.activeExpenses,
            fixture.relevantSettlements,
            monthStart,
          ),
        );
      }),
      { seed: 20261204, numRuns: 100 },
    );
  });

  it("preserves balances with unpopulated ids returned by lean expense queries", () => {
    const fixture = handFixtures[0];
    const me = idOf(fixture.owner);
    const rawExpenses = fixture.activeExpenses.map((expense) => ({
      ...expense,
      paidBy: idOf(expense.paidBy),
      splits: expense.splits.map((split) => ({
        ...split,
        user: idOf(split.user),
      })),
    }));
    const rawSettlements = fixture.relevantSettlements.map((settlement) => ({
      ...settlement,
      from: idOf(settlement.from),
      to: idOf(settlement.to),
    }));
    const monthStart = monthStartForNow();

    expect(
      calculateNetBalances(
        me,
        fixture.friendships,
        rawExpenses,
        rawSettlements,
      ),
    ).toEqual(
      referenceCalculateNetBalances(
        me,
        fixture.friendships,
        rawExpenses,
        rawSettlements,
      ),
    );
    expect(
      calculateDashboardSummary(
        me,
        rawExpenses,
        rawSettlements,
        monthStart,
      ),
    ).toEqual(
      referenceCalculateDashboardSummary(
        me,
        rawExpenses,
        rawSettlements,
        monthStart,
      ),
    );
  });

  it("uses projected lean records without populate for friend balances", async () => {
    const fixture = handFixtures[0];
    installFixture(fixture);

    await expect(
      fetchFriendBalances({ userId: fixture.owner._id }),
    ).resolves.toEqual(expectedFriendBalances(fixture));

    expect(mocks.userFind).toHaveBeenCalledWith({
      _id: { $in: expect.any(Array) },
    });
    expect(querySelections).toEqual(expect.arrayContaining([
      ["user1 user2"],
      ["_id name username avatar"],
      ["_id paidBy splits.user splits.amountPaise splits.status"],
      ["from to status amountPaise expenses allocations.expense allocations.amountPaise"],
    ]));
    expect(queryPopulateCalls).toHaveLength(0);
    expect(queryLeanCalls.length).toBeGreaterThanOrEqual(4);
  });

  it("matches the recent-transactions endpoint against the reference on randomized fixtures", async () => {
    await fc.assert(
      fc.asyncProperty(generatedFixture, async (fixture) => {
        installFixture(fixture);
        await expect(fetchRecentTransactions({ userId: fixture.owner._id })).resolves.toEqual(
          referenceBuildRecentTransactions(
            idOf(fixture.owner),
            fixture.activeExpenses,
            fixture.relevantSettlements,
          ),
        );
      }),
      { seed: 20261205, numRuns: 60 },
    );
  });
});
