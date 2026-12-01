import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  processSettlementResponse: vi.fn(),
}));

vi.mock("./notification.service.js", () => ({
  processSettlementResponse: mocks.processSettlementResponse,
}));

import { respondToSettlement } from "./notification.controller.js";

const expectNoPaiseKeys = (value) => {
  if (Array.isArray(value)) {
    value.forEach(expectNoPaiseKeys);
    return;
  }
  if (!value || typeof value !== "object") return;

  for (const [key, child] of Object.entries(value)) {
    expect(key).not.toMatch(/Paise$/);
    expectNoPaiseKeys(child);
  }
};

describe("notification settlement response money contract", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns rupee amounts instead of persisted paise fields", async () => {
    mocks.processSettlementResponse.mockResolvedValue({
      _id: "settlement-id",
      amountPaise: 1234,
      currency: "INR",
      allocations: [{ expense: "expense-id", amountPaise: 1234 }],
    });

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
      },
    };

    respondToSettlement(
      {
        user: "recipient-id",
        params: { id: "notification-id" },
        body: { status: "accepted" },
      },
      response,
      rejectResponse,
    );
    await responseComplete;

    expect(response.statusCode).toBe(200);
    expect(response.body.settlement.amount).toBe(12.34);
    expect(response.body.settlement.allocations[0].amount).toBe(12.34);
    expectNoPaiseKeys(response.body);
  });
});
