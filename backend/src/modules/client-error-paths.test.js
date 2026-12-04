import express from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { errorHandler } from "../middleware/error.middleware.js";
import { asyncHandler } from "../utils/asyncHandler.js";

const mocks = vi.hoisted(() => ({
  startSession: vi.fn(),
  groupFindOne: vi.fn(),
  groupFindById: vi.fn(),
  expenseFind: vi.fn(),
  settlementFind: vi.fn(),
  settlementFindById: vi.fn(),
  settlementFindOneAndUpdate: vi.fn(),
  friendshipFindOne: vi.fn(),
  friendRequestFindOne: vi.fn(),
  getCache: vi.fn(),
  setCache: vi.fn(),
  incrementDashboardVersions: vi.fn(),
  incrementGroupBalanceVersion: vi.fn(),
  logGroupBalanceInvalidation: vi.fn(),
  socketSendToUser: vi.fn(),
  socketSendToRoom: vi.fn(),
  socketJoinRoom: vi.fn(),
  socketLeaveRoom: vi.fn(),
}));

vi.mock("mongoose", () => ({
  default: {
    startSession: mocks.startSession,
  },
}));

vi.mock("../models/Group.model.js", () => ({
  default: {
    findOne: mocks.groupFindOne,
    findById: mocks.groupFindById,
    updateOne: vi.fn(),
  },
}));

vi.mock("../models/Expense.model.js", () => ({
  default: {
    find: mocks.expenseFind,
    create: vi.fn(),
  },
}));

vi.mock("../models/Settlement.model.js", () => ({
  default: {
    find: mocks.settlementFind,
    findById: mocks.settlementFindById,
    findOneAndUpdate: mocks.settlementFindOneAndUpdate,
  },
}));

vi.mock("../models/Friendship.model.js", () => ({
  default: {
    findOne: mocks.friendshipFindOne,
  },
}));

vi.mock("../models/FriendRequest.model.js", () => ({
  default: {
    findOne: mocks.friendRequestFindOne,
  },
}));

vi.mock("../models/Notification.model.js", () => ({
  default: {
    create: vi.fn(),
  },
}));

vi.mock("../models/User.model.js", () => ({
  default: {
    findById: vi.fn(),
  },
}));

vi.mock("../utils/cache.js", () => ({
  getCache: mocks.getCache,
  setCache: mocks.setCache,
}));

vi.mock("../utils/dashboardVersion.js", () => ({
  incrementDashboardVersions: mocks.incrementDashboardVersions,
}));

vi.mock("../utils/groupBalanceVersion.js", () => ({
  incrementGroupBalanceVersion: mocks.incrementGroupBalanceVersion,
  logGroupBalanceInvalidation: mocks.logGroupBalanceInvalidation,
}));

vi.mock("../utils/balanceUtils.js", () => ({
  allocateSettlementsFIFO: vi.fn(),
  calculateFriendBalance: vi.fn(),
}));

vi.mock("../socket/socketManager.js", () => ({
  socketManager: {
    sendToUser: mocks.socketSendToUser,
    sendToRoom: mocks.socketSendToRoom,
    joinRoom: mocks.socketJoinRoom,
    leaveRoom: mocks.socketLeaveRoom,
  },
}));

import { leaveGroup, removeMember, createGroupExpense } from "./group/group.service.js";
import { approveSettlement } from "./settlements/settlement.service.js";
import { initiateFriendRequest } from "./friends/friend.service.js";

const makeSession = () => ({
  withTransaction: vi.fn(async (callback) => callback()),
  endSession: vi.fn(),
});

const makeQuery = (result) => {
  const query = {
    populate: vi.fn(),
    select: vi.fn(),
    session: vi.fn().mockResolvedValue(result),
  };
  query.populate.mockReturnValue(query);
  query.select.mockReturnValue(query);
  return query;
};

const postAndCaptureError = async (serviceCall) => {
  const app = express();

  app.use(express.json());
  app.post(
    "/",
    asyncHandler(async (req, res) => {
      await serviceCall(req);
      res.status(204).end();
    }),
  );
  app.use(errorHandler);

  const server = await new Promise((resolve) => {
    const listeningServer = app.listen(0, "127.0.0.1", () => {
      resolve(listeningServer);
    });
  });

  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });

    return {
      status: response.status,
      body: await response.json(),
    };
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
};

describe("client service errors reach HTTP responses", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.startSession.mockResolvedValue(makeSession());
  });

  it("reports an outstanding balance when leaving a group", async () => {
    const groupId = "64a000000000000000000001";
    const memberId = "64a000000000000000000002";
    const creatorId = "64a000000000000000000003";
    const group = {
      createdBy: creatorId,
      members: [
        { user: memberId, status: "active" },
        { user: creatorId, status: "active" },
      ],
      balanceVersion: 0,
    };
    const populatedGroup = {
      members: [
        {
          user: { _id: memberId, name: "Member", email: "member@example.test" },
          status: "active",
        },
        {
          user: { _id: creatorId, name: "Creator", email: "creator@example.test" },
          status: "active",
        },
      ],
      balanceVersion: 0,
    };

    mocks.groupFindOne
      .mockReturnValueOnce(makeQuery(group))
      .mockReturnValueOnce(makeQuery(populatedGroup));
    mocks.expenseFind.mockReturnValue(makeQuery([
      {
        _id: "64a000000000000000000004",
        paidBy: creatorId,
        splits: [{ user: memberId, amountPaise: 10000, status: "accepted" }],
      },
    ]));
    mocks.settlementFind.mockReturnValue(makeQuery([]));
    mocks.getCache.mockResolvedValue(null);

    const response = await postAndCaptureError(() =>
      leaveGroup(memberId, groupId),
    );

    expect(response.status).toBe(400);
    expect(response.body.message).toBe(
      "You cannot leave the group because you have an outstanding balance. You owe ₹100.00.",
    );
  });

  it("rejects removing a group member when the caller is not the creator", async () => {
    const groupId = "64a000000000000000000001";
    const creatorId = "64a000000000000000000003";
    mocks.groupFindOne.mockReturnValue(makeQuery({
      createdBy: creatorId,
      members: [{ user: creatorId, status: "active" }],
    }));

    const response = await postAndCaptureError(() =>
      removeMember("64a000000000000000000005", groupId, "64a000000000000000000002"),
    );

    expect(response.status).toBe(403);
    expect(response.body.message).toBe(
      "Access denied. Only an active group creator can remove members",
    );
  });

  it("reports an already accepted settlement", async () => {
    const session = makeSession();
    mocks.startSession.mockResolvedValue(session);
    mocks.settlementFindOneAndUpdate.mockResolvedValue(null);
    mocks.settlementFindById.mockReturnValue({
      session: vi.fn().mockResolvedValue({
        to: "64a000000000000000000002",
        status: "accepted",
      }),
    });

    const response = await postAndCaptureError(() =>
      approveSettlement({
        userId: "64a000000000000000000002",
        settlementId: "64a000000000000000000006",
      }),
    );

    expect(response.status).toBe(400);
    expect(response.body.message).toBe("Settlement already accepted");
  });

  it("reports a duplicate friend request", async () => {
    mocks.friendshipFindOne.mockReturnValue({
      session: vi.fn().mockResolvedValue(null),
    });
    mocks.friendRequestFindOne.mockReturnValue({
      session: vi.fn().mockResolvedValue({ status: "pending" }),
    });

    const response = await postAndCaptureError(() =>
      initiateFriendRequest({
        fromUserId: "64a000000000000000000002",
        toUserId: "64a000000000000000000003",
      }),
    );

    expect(response.status).toBe(400);
    expect(response.body.message).toBe("Friend request already exists");
  });

  it("reports invalid group expense shares", async () => {
    const session = makeSession();
    mocks.startSession.mockResolvedValue(session);
    mocks.groupFindOne.mockReturnValue({
      session: vi.fn().mockResolvedValue({
        members: [
          { user: "64a000000000000000000002", status: "active" },
          { user: "64a000000000000000000003", status: "active" },
        ],
      }),
    });

    const response = await postAndCaptureError(() =>
      createGroupExpense(
        "64a000000000000000000002",
        "64a000000000000000000001",
        {
          totalAmount: 100,
          splits: [
            { user: "64a000000000000000000002", amount: 30 },
            { user: "64a000000000000000000003", amount: 30 },
          ],
        },
      ),
    );

    expect(response.status).toBe(400);
    expect(response.body.message).toBe(
      "Split amounts must equal the total amount exactly.",
    );
  });
});
