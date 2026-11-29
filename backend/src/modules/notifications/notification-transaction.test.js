import mongoose from "mongoose";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  events: [],
  persistedNotifications: [],
  inTransaction: false,
  transactionCommitted: false,
  abortTransaction: false,
  throwOnNotificationCreated: false,
}));

const mocks = vi.hoisted(() => ({
  friendshipFindOne: vi.fn(),
  friendRequestFindOne: vi.fn(),
  userFindById: vi.fn(),
}));

vi.mock("../../models/Friendship.model.js", () => ({
  default: { findOne: mocks.friendshipFindOne },
}));

vi.mock("../../models/FriendRequest.model.js", () => ({
  default: class FriendRequest {
    static findOne(...args) {
      return mocks.friendRequestFindOne(...args);
    }

    constructor(fields) {
      Object.assign(this, fields);
    }

    async save() {
      return this;
    }
  },
}));

vi.mock("../../models/User.model.js", () => ({
  default: { findById: mocks.userFindById },
}));

vi.mock("../../socket/socketManager.js", () => ({
  socketManager: {
    sendToUser: (userId, event, data) => {
      if (event === "notification_created" && state.throwOnNotificationCreated) {
        throw new Error("socket unavailable");
      }

      state.events.push({
        userId,
        event,
        data,
        inTransaction: state.inTransaction,
        transactionCommitted: state.transactionCommitted,
      });
    },
  },
}));

import Notification from "../../models/Notification.model.js";
import { initiateFriendRequest } from "../friends/friend.service.js";
import { getNotifications } from "./notification.controller.js";

const makeSession = () => ({
  withTransaction: vi.fn(async (callback) => {
    state.inTransaction = true;
    try {
      const result = await callback();
      if (state.abortTransaction) {
        throw new Error("transaction aborted");
      }
      state.transactionCommitted = true;
      return result;
    } finally {
      state.inTransaction = false;
    }
  }),
  endSession: vi.fn(),
});

const makeQuery = (values) => {
  let result = values;
  const query = {
    populate: () => query,
    sort: () => query,
    skip: () => query,
    limit: (limit) => {
      result = result.slice(0, limit);
      return query;
    },
    then: (resolve, reject) => Promise.resolve(result).then(resolve, reject),
  };
  return query;
};

describe("notification transaction delivery", () => {
  const senderId = "64a000000000000000000001";
  const recipientId = "64a000000000000000000002";

  beforeEach(() => {
    vi.restoreAllMocks();
    state.events.length = 0;
    state.persistedNotifications.length = 0;
    state.inTransaction = false;
    state.transactionCommitted = false;
    state.abortTransaction = false;
    state.throwOnNotificationCreated = false;

    const session = makeSession();
    vi.spyOn(mongoose, "startSession").mockResolvedValue(session);

    mocks.friendshipFindOne.mockReturnValue({
      session: vi.fn().mockResolvedValue(null),
    });
    mocks.friendRequestFindOne.mockReturnValue({
      session: vi.fn().mockResolvedValue(null),
    });
    mocks.userFindById.mockReturnValue({
      select: () => ({
        session: vi.fn().mockResolvedValue({ name: "Sender" }),
      }),
    });
    vi.spyOn(Notification.prototype, "populate").mockImplementation(
      async function () {
        return this;
      },
    );
    vi.spyOn(Notification.prototype, "save").mockImplementation(
      async function () {
        state.persistedNotifications.push(this);
        await Notification.schema.s.hooks.execPost("save", this, [this]);
        return this;
      },
    );
  });

  const sendFriendRequest = () =>
    initiateFriendRequest({ fromUserId: senderId, toUserId: recipientId });

  it("does not emit when the transaction aborts", async () => {
    state.abortTransaction = true;

    await expect(sendFriendRequest()).rejects.toThrow("transaction aborted");

    expect(
      state.events.filter((event) => event.event === "notification_created"),
    ).toHaveLength(0);
  });

  it("emits exactly once after the transaction commits", async () => {
    await sendFriendRequest();

    const events = state.events.filter(
      (event) => event.event === "notification_created",
    );
    expect(events).toHaveLength(1);
    expect(events[0].inTransaction).toBe(false);
    expect(events[0].transactionCommitted).toBe(true);
  });

  it("keeps a saved notification retrievable when socket delivery throws", async () => {
    state.throwOnNotificationCreated = true;

    await expect(sendFriendRequest()).resolves.toBeDefined();
    expect(state.persistedNotifications).toHaveLength(1);

    vi.spyOn(Notification, "countDocuments").mockImplementation(
      async (filter) =>
        state.persistedNotifications.filter(
          (notification) =>
            notification.recipient.toString() === recipientId &&
            (filter.read === undefined || notification.read === filter.read),
        ).length,
    );
    vi.spyOn(Notification, "find").mockImplementation((filter) =>
      makeQuery(
        state.persistedNotifications.filter(
          (notification) =>
            notification.recipient.toString() === filter.recipient.toString(),
        ),
      ),
    );

    let resolveResponse;
    let rejectResponse;
    const responseComplete = new Promise((resolve, reject) => {
      resolveResponse = resolve;
      rejectResponse = reject;
    });
    const response = {
      statusCode: undefined,
      body: undefined,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(body) {
        this.body = body;
        resolveResponse();
        return this;
      },
    };
    getNotifications(
      { user: recipientId, query: {} },
      response,
      (error) => rejectResponse(error),
    );
    await responseComplete;

    expect(response.statusCode).toBe(200);
    expect(response.body.items).toHaveLength(1);
    expect(response.body.items[0].recipient.toString()).toBe(recipientId);
  });
});
