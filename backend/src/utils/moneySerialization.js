import { paiseToRupees } from "../modules/expenses/expenseMoney.js";

const serializeValue = (value) => {
  if (value === null || value === undefined) return value;
  if (value instanceof Date || Buffer.isBuffer(value)) return value;
  if (typeof value !== "object" || value._bsontype) return value;
  if (Array.isArray(value)) return value.map(serializeValue);

  const source =
    typeof value.toObject === "function" ? value.toObject() : value;
  const result = {};

  for (const [key, child] of Object.entries(source)) {
    if (key === "totalPaise") {
      result.totalAmount = paiseToRupees(child);
    } else if (key === "amountPaise") {
      result.amount = paiseToRupees(child);
    } else if (key === "currency") {
      continue;
    } else {
      result[key] = serializeValue(child);
    }
  }

  return result;
};

export const serializeMoneyPayload = (value) => serializeValue(value);

export const serializeExpense = (expense) => {
  const serialized = serializeMoneyPayload(expense);
  if (serialized && typeof serialized === "object" && !Array.isArray(serialized)) {
    delete serialized.deletedAt;
    delete serialized.deletedBy;
    delete serialized.deleteReason;
    delete serialized.revisionCount;
  }
  return serialized;
};

export const serializeSettlement = (settlement) =>
  serializeMoneyPayload(settlement);
