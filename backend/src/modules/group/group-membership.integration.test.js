import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";
import Expense from "../../models/Expense.model.js";
import Group from "../../models/Group.model.js";
import Notification from "../../models/Notification.model.js";
import User from "../../models/User.model.js";
import {
  addMember,
  calculateGroupBalances,
  createGroupExpense,
  getGroupDetails,
  getMyGroups,
  leaveGroup,
  removeMember,
  settleUpGroup,
} from "./group.service.js";
import { registerSocketHandlers } from "../../socket/socketHandlers.js";
import {
  fetchExpenseDetails,
  removeExpense,
  respondToExpenseSplit,
  updateExpense,
} from "../expenses/expense.service.js";
import { rupeesToPaise } from "../expenses/expenseMoney.js";
import {
  clearDatabase,
  startInMemoryMongo,
  stopInMemoryMongo,
} from "../../test/integration/mongo.js";

const external = vi.hoisted(() => ({
  sendToRoom: vi.fn(),
  sendToUser: vi.fn(),
  joinRoom: vi.fn(),
  leaveRoom: vi.fn(),
  addUser: vi.fn(),
  removeUser: vi.fn(),
  emitNotificationCreated: vi.fn(),
}));

vi.mock("../../socket/socketManager.js", () => ({
  socketManager: external,
}));
vi.mock("../notifications/notification.delivery.js", () => ({
  emitNotificationCreated: external.emitNotificationCreated,
}));

let fixtureNumber = 0;

const createUsers = async (count) => {
  fixtureNumber += 1;
  return User.create(
    Array.from({ length: count }, (_, index) => {
      const username = `member${fixtureNumber}${index}`.slice(0, 20);
      return {
        name: `Member ${index}`,
        username,
        email: `${username}@example.test`,
      };
    }),
  );
};

const createGroup = async (users) =>
  Group.create({
    name: `Test group ${fixtureNumber}`,
    createdBy: users[0]._id,
    members: users.map((user) => ({
      user: user._id,
      status: "active",
      joinedAt: new Date(),
      firstJoinedAt: new Date(),
    })),
  });

const addAcceptedExpense = (group, payer, splits) =>
  Expense.create({
    group: group._id,
    paidBy: payer,
    totalPaise: splits.reduce((total, split) => total + split.amountPaise, 0),
    description: "Seeded integration expense",
    splits: splits.map((split) => ({
      user: split.user,
      amountPaise: split.amountPaise,
      status: "accepted",
    })),
  });

const amountFor = (balances, userId) =>
  balances.memberBalances.find(
    (member) => member.user._id.toString() === userId.toString(),
  )?.balance;

const signedRupeesToPaise = (amount) =>
  amount < 0
    ? -rupeesToPaise(String(-amount))
    : rupeesToPaise(String(amount));

beforeAll(async () => {
  await startInMemoryMongo();
}, 120_000);

beforeEach(async () => {
  await clearDatabase();
  fixtureNumber = 0;
  vi.clearAllMocks();
});

afterAll(async () => {
  await stopInMemoryMongo();
}, 30_000);

describe("group membership lifecycle against MongoDB", () => {
  it("keeps a removed member's debt in balances and settlement recommendations", async () => {
    const [creator, debtor] = await createUsers(2);
    const group = await createGroup([creator, debtor]);
    await addAcceptedExpense(group, creator._id, [
      { user: creator._id, amountPaise: 500 },
      { user: debtor._id, amountPaise: 500 },
    ]);
    external.emitNotificationCreated.mockImplementation(async (notification) => {
      expect(await Notification.exists({ _id: notification._id })).toBeTruthy();
    });

    await removeMember(creator._id, group._id, debtor._id, "left the project");
    expect(external.emitNotificationCreated).toHaveBeenCalledTimes(1);
    expect(await Notification.countDocuments({
      recipient: debtor._id,
      type: "group_removed",
    })).toBe(1);

    const balances = await calculateGroupBalances(creator._id, group._id);
    expect(amountFor(balances, debtor._id)).toBe(-5);
    expect(
      balances.memberBalances.reduce(
        (sum, member) => sum + signedRupeesToPaise(member.balance),
        0,
      ),
    ).toBe(0);
    expect(
      balances.settlements.some(
        (settlement) =>
          settlement.from._id.toString() === debtor._id.toString()
          && settlement.to._id.toString() === creator._id.toString(),
      ),
    ).toBe(true);
  });

  it("checks leave balances transactionally and protects the creator", async () => {
    const [creator, member] = await createUsers(2);
    const group = await createGroup([creator, member]);
    await addAcceptedExpense(group, creator._id, [
      { user: creator._id, amountPaise: 700 },
      { user: member._id, amountPaise: 300 },
    ]);

    await expect(leaveGroup(member._id, group._id)).rejects.toMatchObject({
      statusCode: 400,
    });
    await expect(leaveGroup(creator._id, group._id)).rejects.toMatchObject({
      statusCode: 400,
    });
    await expect(
      removeMember(creator._id, group._id, creator._id),
    ).rejects.toMatchObject({ statusCode: 400 });

    await removeExpense({
      userId: creator._id,
      expenseId: (await Expense.findOne({ group: group._id }))._id,
      deleteReason: "Clearing balance for zero-balance leave test",
    });
    await expect(leaveGroup(member._id, group._id)).resolves.toMatchObject({
      success: true,
    });
  });

  it("races leaving against creating an expense that includes the member", async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 0, max: 1000 }), async (amount) => {
        const [creator, member] = await createUsers(2);
        const group = await createGroup([creator, member]);
        const [leaveResult, expenseResult] = await Promise.allSettled([
          leaveGroup(member._id, group._id),
          createGroupExpense(member._id, group._id, {
            totalAmount: 10,
            description: `Concurrent expense ${amount}`,
            splits: [
              { user: member._id, amount: 5 },
              { user: creator._id, amount: 5 },
            ],
          }),
        ]);
        const finalGroup = await Group.findById(group._id);
        const balances = await calculateGroupBalances(creator._id, group._id);
        const memberEntry = finalGroup.members.find(
          (entry) => entry.user.toString() === member._id.toString(),
        );

        expect(
          memberEntry.status !== "active"
            && amountFor(balances, member._id) !== 0,
        ).toBe(false);
        expect(
          [leaveResult, expenseResult].every(
            (result) =>
              result.status === "fulfilled"
              || result.reason?.statusCode === 400
              || result.reason?.statusCode === 403
              || result.reason?.statusCode === 409,
          ),
        ).toBe(true);
      }),
      { numRuns: 10 },
    );
  }, 60_000);

  it("uses the group write to serialize a pre-read leave/create race", async () => {
    const [creator, member] = await createUsers(2);
    const group = await createGroup([creator, member]);
    const originalGroupFindOne = Group.findOne;
    const originalExpenseCreate = Expense.create;
    const observedSessions = new Set();
    let initialGroupReads = 0;
    let releaseInitialReads;
    const initialReadsReady = new Promise((resolve) => {
      releaseInitialReads = resolve;
    });
    let finishLeave;
    const leaveFinished = new Promise((resolve) => {
      finishLeave = resolve;
    });

    Group.findOne = function (...args) {
      const query = originalGroupFindOne.apply(this, args);
      const originalSession = query.session.bind(query);
      query.session = function (session) {
        originalSession(session);
        if (observedSessions.has(session)) return query;
        observedSessions.add(session);
        const originalExec = query.exec.bind(query);
        query.exec = async function (...execArgs) {
          const result = await originalExec(...execArgs);
          if (initialGroupReads < 2) {
            initialGroupReads += 1;
            if (initialGroupReads === 2) releaseInitialReads();
            await initialReadsReady;
          }
          return result;
        };
        return query;
      };
      return query;
    };
    Expense.create = async function (...args) {
      if (args[1]?.session) await leaveFinished;
      return originalExpenseCreate.apply(this, args);
    };

    try {
      const leaveResult = leaveGroup(member._id, group._id)
        .finally(finishLeave);
      const expenseResult = createGroupExpense(member._id, group._id, {
        totalAmount: 10,
        description: "Expense after concurrent leave",
        splits: [
          { user: member._id, amount: 5 },
          { user: creator._id, amount: 5 },
        ],
      });
      const [leaveOutcome, expenseOutcome] = await Promise.allSettled([
        leaveResult,
        expenseResult,
      ]);

      expect(leaveOutcome.status).toBe("fulfilled");
      expect(expenseOutcome.status).toBe("rejected");
      const finalGroup = await Group.findById(group._id);
      const balances = await calculateGroupBalances(creator._id, group._id);
      const memberEntry = finalGroup.members.find(
        (entry) => entry.user.toString() === member._id.toString(),
      );
      expect(memberEntry.status).toBe("left");
      expect(amountFor(balances, member._id)).toBe(0);
    } finally {
      Group.findOne = originalGroupFindOne;
      Expense.create = originalExpenseCreate;
    }
  }, 60_000);

  it("reactivates a former member without changing firstJoinedAt or their balance", async () => {
    const [creator, member] = await createUsers(2);
    const group = await createGroup([creator, member]);
    await addAcceptedExpense(group, creator._id, [
      { user: creator._id, amountPaise: 500 },
      { user: member._id, amountPaise: 500 },
    ]);
    const originalEntry = (await Group.findById(group._id)).members[1];
    const originalFirstJoinedAt = originalEntry.firstJoinedAt;

    await removeMember(creator._id, group._id, member._id);
    const balanceBefore = await calculateGroupBalances(creator._id, group._id);
    await addMember(creator._id, group._id, member.username);

    const rejoinedGroup = await Group.findById(group._id);
    const rejoinedEntry = rejoinedGroup.members.find(
      (entry) => entry.user.toString() === member._id.toString(),
    );
    const balanceAfter = await calculateGroupBalances(creator._id, group._id);
    expect(rejoinedEntry.status).toBe("active");
    expect(rejoinedEntry.firstJoinedAt).toEqual(originalFirstJoinedAt);
    expect(rejoinedEntry.leftAt).toBeNull();
    expect(rejoinedEntry.removedBy).toBeNull();
    expect(amountFor(balanceAfter, member._id)).toBe(
      amountFor(balanceBefore, member._id),
    );
  });

  it("keeps former members read-only except for settling their own debt", async () => {
    const [creator, debtor, invitee] = await createUsers(3);
    const group = await createGroup([creator, debtor]);
    await addAcceptedExpense(group, creator._id, [
      { user: creator._id, amountPaise: 500 },
      { user: debtor._id, amountPaise: 500 },
    ]);
    await removeMember(creator._id, group._id, debtor._id);

    await expect(
      createGroupExpense(debtor._id, group._id, {
        totalAmount: 10,
        splits: [
          { user: debtor._id, amount: 5 },
          { user: creator._id, amount: 5 },
        ],
      }),
    ).rejects.toMatchObject({ statusCode: 403 });
    await expect(
      createGroupExpense(creator._id, group._id, {
        totalAmount: 10,
        splits: [
          { user: creator._id, amount: 5 },
          { user: debtor._id, amount: 5 },
        ],
      }),
    ).rejects.toMatchObject({ statusCode: 400 });
    await expect(
      addMember(debtor._id, group._id, invitee.username),
    ).rejects.toMatchObject({ statusCode: 403 });
    await expect(
      removeMember(debtor._id, group._id, creator._id),
    ).rejects.toMatchObject({ statusCode: 403 });

    const balances = await calculateGroupBalances(debtor._id, group._id);
    expect(amountFor(balances, debtor._id)).toBe(-5);
    await expect(
      settleUpGroup(debtor._id, group._id, {
        toUserId: creator._id,
        amount: 5,
      }),
    ).resolves.toBeTruthy();
  });

  it("rejects former members in edited splits and split responses", async () => {
    const [creator, member] = await createUsers(2);
    const group = await createGroup([creator, member]);
    const expense = await createGroupExpense(creator._id, group._id, {
      totalAmount: 10,
      description: "Active group expense",
      splits: [
        { user: creator._id, amount: 5 },
        { user: member._id, amount: 5 },
      ],
    });
    await removeMember(creator._id, group._id, member._id);

    await expect(
      updateExpense({
        userId: creator._id,
        expenseId: expense._id,
        totalAmount: 10,
        description: "Include former member",
        splits: [
          { user: creator._id, amount: 5 },
          { user: member._id, amount: 5 },
        ],
      }),
    ).rejects.toMatchObject({ statusCode: 400 });
    await expect(
      respondToExpenseSplit({
        userId: member._id,
        expenseId: expense._id,
        status: "accepted",
      }),
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it("allows former members to read group expenses they did not participate in", async () => {
    const [creator, participant, former] = await createUsers(3);
    const group = await createGroup([creator, participant, former]);
    const expense = await addAcceptedExpense(group, creator._id, [
      { user: creator._id, amountPaise: 1000 },
      { user: participant._id, amountPaise: 1000 },
    ]);
    expense.description = "Former member readable expense";
    await expense.save();
    await removeMember(creator._id, group._id, former._id);

    await expect(
      fetchExpenseDetails({ userId: former._id, expenseId: expense._id }),
    ).resolves.toMatchObject({ title: "Former member readable expense" });
  });

  it("serializes active and former members without exposing embedded metadata", async () => {
    const [creator, active, former] = await createUsers(3);
    const group = await createGroup([creator, active, former]);
    await removeMember(creator._id, group._id, former._id);

    const response = await getGroupDetails(former._id, group._id);
    expect(response.members.map((member) => member._id.toString()))
      .toEqual([creator._id.toString(), active._id.toString()]);
    expect(response.members[0]).toMatchObject({
      name: creator.name,
      email: creator.email,
      username: creator.username,
    });
    expect(response.members[0]).not.toHaveProperty("status");
    expect(response.formerMembers).toHaveLength(1);
    expect(response.formerMembers[0]).toMatchObject({
      status: "removed",
      user: { _id: former._id },
    });
    expect(response.formerMembers[0].removedAt).toBeInstanceOf(Date);
    expect(response.formerMembers[0]).not.toHaveProperty("leftAt");
    expect(response.formerMembers[0]).not.toHaveProperty("joinedAt");
    expect(response.formerMembers[0]).not.toHaveProperty("firstJoinedAt");
    expect(response.formerMembers[0]).not.toHaveProperty("removedBy");
    expect(JSON.stringify(response)).not.toMatch(/Paise/);
    expect((await getMyGroups(former._id)).some(
      (item) => item._id.toString() === group._id.toString(),
    )).toBe(false);
  });

  it("auto-joins active members only when their sockets connect", async () => {
    const [creator, former] = await createUsers(2);
    const group = await createGroup([creator, former]);
    await removeMember(creator._id, group._id, former._id);
    let onConnection;
    registerSocketHandlers({
      on: (event, handler) => {
        if (event === "connection") onConnection = handler;
      },
    });

    const connectUser = async (userId) => {
      const socket = {
        id: `socket-${userId}`,
        user: userId.toString(),
        join: vi.fn(),
        on: vi.fn(),
        disconnect: vi.fn(),
        emit: vi.fn(),
      };
      await onConnection(socket);
      return socket;
    };

    const activeSocket = await connectUser(creator._id);
    const formerSocket = await connectUser(former._id);
    expect(activeSocket.join).toHaveBeenCalledWith(`group:${group._id}`);
    expect(formerSocket.join).not.toHaveBeenCalledWith(`group:${group._id}`);
  });

  it("keeps group balances zero across random expenses and membership transitions", async () => {
    const expenseArbitrary = fc.array(
      fc.record({
        payer: fc.integer({ min: 0, max: 2 }),
        amounts: fc.tuple(
          fc.integer({ min: 0, max: 1000 }),
          fc.integer({ min: 0, max: 1000 }),
          fc.integer({ min: 0, max: 1000 }),
        ),
      }).filter(({ amounts }) => amounts.some((amount) => amount > 0)),
      { minLength: 1, maxLength: 3 },
    );
    const transitionArbitrary = fc.array(
      fc.record({
        member: fc.integer({ min: 1, max: 2 }),
        action: fc.constantFrom("leave", "remove", "rejoin"),
      }),
      { minLength: 1, maxLength: 5 },
    );

    await fc.assert(
      fc.asyncProperty(
        expenseArbitrary,
        transitionArbitrary,
        async (expenses, transitions) => {
          const users = await createUsers(3);
          const group = await createGroup(users);
          for (const expense of expenses) {
            await addAcceptedExpense(
              group,
              users[expense.payer]._id,
              expense.amounts.map((amountPaise, index) => ({
                user: users[index]._id,
                amountPaise,
              })).filter((split) => split.amountPaise > 0),
            );
          }

          for (const { member: index, action } of transitions) {
            const user = users[index];
            const currentGroup = await Group.findById(group._id);
            const entry = currentGroup.members.find(
              (item) => item.user.toString() === user._id.toString(),
            );
            if (action === "rejoin" && entry.status !== "active") {
              await addMember(users[0]._id, group._id, user.username);
            } else if (action === "remove" && entry.status === "active") {
              await removeMember(users[0]._id, group._id, user._id);
            } else if (action === "leave" && entry.status === "active") {
              const balances = await calculateGroupBalances(user._id, group._id);
              if (amountFor(balances, user._id) === 0) {
                await leaveGroup(user._id, group._id);
              }
            }

            const balances = await calculateGroupBalances(
              users[0]._id,
              group._id,
            );
            expect(
              balances.memberBalances.reduce(
                (total, member) =>
                  total + signedRupeesToPaise(member.balance),
                0,
              ),
            ).toBe(0);
          }
        },
      ),
      { numRuns: 5 },
    );
  }, 120_000);
});
