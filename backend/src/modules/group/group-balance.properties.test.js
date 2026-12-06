import { beforeEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";
import { rupeesToPaise } from "../expenses/expenseMoney.js";

const mocks = vi.hoisted(() => ({
  groupFindOne: vi.fn(),
  expenseFind: vi.fn(),
  settlementFind: vi.fn(),
}));

vi.mock("../../models/Group.model.js", () => ({
  default: {
    findOne: mocks.groupFindOne,
  },
}));

vi.mock("../../models/Expense.model.js", () => ({
  default: {
    find: mocks.expenseFind,
  },
}));

vi.mock("../../models/Settlement.model.js", () => ({
  default: {
    find: mocks.settlementFind,
  },
}));

import { calculateGroupBalances } from "./group.service.js";

const ids = [
  "aaaaaaaaaaaaaaaaaaaaaaaa",
  "bbbbbbbbbbbbbbbbbbbbbbbb",
  "cccccccccccccccccccccccc",
];
const groupId = "dddddddddddddddddddddddd";

let group;
let expenses;
let settlements;

const signedRupeesToPaise = (amount) =>
  amount < 0
    ? -rupeesToPaise(String(-amount))
    : rupeesToPaise(String(amount));

const installGroupData = () => {
  mocks.groupFindOne.mockReturnValue({
    populate: vi.fn().mockImplementation(async () => group),
  });
  mocks.expenseFind.mockImplementation(async () => expenses);
  mocks.settlementFind.mockImplementation(async () => settlements);
};

beforeEach(() => {
  vi.clearAllMocks();
  group = {
    _id: groupId,
    balanceVersion: 1,
    members: ids.map((_id, index) => ({
      user: {
        _id,
        name: `Member ${index}`,
        email: `member${index}@example.test`,
      },
      status: "active",
    })),
  };
  expenses = [];
  settlements = [];
  installGroupData();
});

const randomGroupExpenseArbitrary = fc
  .tuple(
    fc.integer({ min: 0, max: 2 }),
    fc.integer({ min: 0, max: 100_000 }),
    fc.integer({ min: 0, max: 100_000 }),
    fc.integer({ min: 0, max: 100_000 }),
  )
  .filter(([, first, second, third]) => first + second + third > 0)
  .map(([payerIndex, first, second, third]) => {
    const amounts = [first, second, third];
    return {
      paidBy: ids[payerIndex],
      totalPaise: amounts.reduce((sum, amount) => sum + amount, 0),
      splits: amounts.map((amountPaise, splitIndex) => ({
        user: ids[splitIndex],
        amountPaise,
        status: "accepted",
      })),
    };
  });

describe("integer-paise group balance properties", () => {
  it("keeps all member balances at an exact zero-sum", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(randomGroupExpenseArbitrary, {
          minLength: 1,
          maxLength: 5,
        }),
        async (generatedExpenses) => {
          expenses = generatedExpenses;
          settlements = [];
          installGroupData();
          const result = await calculateGroupBalances(ids[0], groupId);
          const balances = result.memberBalances.map(({ balance }) =>
            signedRupeesToPaise(balance),
          );

          expect(balances.reduce((sum, balance) => sum + balance, 0)).toBe(0);
          expect(result.fewestPayments.algorithm).toBe("exact");
          expect(result.fewestPayments.transferCount).toBeLessThanOrEqual(
            result.fewestPayments.standardTransferCount,
          );
          expect(result.fewestPayments.executable).toBe(false);
          const remainingBalances = new Map(
            result.memberBalances.map(({ user }, index) => [
              user._id,
              balances[index],
            ]),
          );
          for (const transfer of result.fewestPayments.transfers) {
            const amountPaise = rupeesToPaise(String(transfer.amount));
            remainingBalances.set(
              transfer.from,
              remainingBalances.get(transfer.from) + amountPaise,
            );
            remainingBalances.set(
              transfer.to,
              remainingBalances.get(transfer.to) - amountPaise,
            );
          }
          expect([...remainingBalances.values()]).toEqual([0, 0, 0]);
          expect(rupeesToPaise(String(result.totalExpenses))).toBe(
            generatedExpenses.reduce(
              (sum, item) =>
                sum +
                item.splits.reduce(
                  (splitSum, split) => splitSum + split.amountPaise,
                  0,
                ),
              0,
            ),
          );
        },
      ),
      { seed: 20260524, numRuns: 1000 },
    );
  });

  it("fully settles every group balance when recommendations are applied", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 10_000 }),
        fc.integer({ min: 0, max: 2 }),
        async (debtPaise, debtorIndex) => {
          const creditorIndex = (debtorIndex + 1) % ids.length;
          const payerIndex = creditorIndex;
          const amounts = ids.map((_id, index) =>
            index === debtorIndex ? debtPaise : 0,
          );
          expenses = [{
            _id: "111111111111111111111111",
            paidBy: ids[payerIndex],
            totalPaise: debtPaise,
            splits: amounts.map((amountPaise, index) => ({
              user: ids[index],
              amountPaise,
              status: "accepted",
            })),
          }];
          settlements = [];
          installGroupData();

          const before = await calculateGroupBalances(ids[0], groupId);
          const beforeDebtorBalance = before.memberBalances.find(
            ({ user }) => user._id === ids[debtorIndex],
          ).balance;
          expect(signedRupeesToPaise(beforeDebtorBalance)).toBe(-debtPaise);

          settlements = before.settlements.map((recommendation, index) => ({
            _id: `eeeeeeeeeeeeeeeeeeeeee${String(index).padStart(2, "0")}`,
            from: recommendation.from._id,
            to: recommendation.to._id,
            group: groupId,
            status: "accepted",
            amountPaise: rupeesToPaise(String(recommendation.amount)),
            expenses: [],
            allocations: [],
          }));
          installGroupData();

          const after = await calculateGroupBalances(ids[0], groupId);
          expect(after.memberBalances.map(({ balance }) =>
            signedRupeesToPaise(balance),
          )).toEqual(ids.map(() => 0));
        },
      ),
      { seed: 20260525, numRuns: 1000 },
    );
  }, 30000);

  it("falls back to greedy when exact optimization exceeds its member limit", async () => {
    const memberIds = Array.from({ length: 21 }, (_, index) =>
      String(index + 1).padStart(24, "0"),
    );
    group.members = memberIds.map((_id, index) => ({
      user: {
        _id: memberIds[index],
        name: `Member ${index}`,
        email: `member${index}@example.test`,
      },
      status: "active",
    }));
    expenses = [{
      _id: "111111111111111111111111",
      paidBy: memberIds[0],
      totalPaise: 2000,
      splits: memberIds.map((id, index) => ({
        user: id,
        amountPaise: index === 0 ? 0 : 100,
        status: "accepted",
      })),
    }];
    settlements = [];
    installGroupData();

    const result = await calculateGroupBalances(memberIds[0], groupId);

    expect(result.fewestPayments.algorithm).toBe("greedy");
    expect(result.fewestPayments.transferCount).toBeLessThanOrEqual(
      result.fewestPayments.standardTransferCount,
    );
    expect(result.fewestPayments.transfers).toHaveLength(20);
    expect(result.fewestPayments.transfers[0]).toHaveProperty("amount");
    expect(result.fewestPayments.transfers[0]).not.toHaveProperty("amountPaise");
  });
});
