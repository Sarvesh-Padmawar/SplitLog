import { ApiError } from "../../utils/ApiError.js";
import { formatRupees } from "../../utils/money.js";

export const MAX_ANALYTICS_EXPORT_ROWS = 10_000;

const headers = ["date", "description", "category", "group", "my share", "paid by me", "total amount"];
const formulaLeading = /^[=+\-@\t\r]/;

const safeCell = (value) => {
  const text = value == null ? "" : String(value);
  const safeText = formulaLeading.test(text) ? `'${text}` : text;
  return `"${safeText.replace(/"/g, '""')}"`;
};

const moneyText = (value) =>
  typeof value === "number" ? value.toFixed(2) : String(value ?? "0.00");

export const serializeAnalyticsCsv = (rows) => {
  if (rows.length > MAX_ANALYTICS_EXPORT_ROWS) {
    throw new ApiError(413, "CSV export is limited to 10,000 rows.");
  }
  const lines = [
    headers,
    ...rows.map((row) => [
      row.date,
      row.description,
      row.category,
      row.group,
      moneyText(row.myShare),
      row.paidByMe,
      moneyText(row.totalAmount),
    ]),
  ];
  return `\uFEFF${lines.map((line) => line.map(safeCell).join(",")).join("\r\n")}`;
};

export const paiseToCsvMoney = formatRupees;
