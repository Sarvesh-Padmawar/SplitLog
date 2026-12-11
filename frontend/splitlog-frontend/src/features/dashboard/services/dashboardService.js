import api from "../../../shared/services/axios";

export const fetchSummary = () =>
  api.get("/dashboard/summary").then((r) => r.data);

export const fetchRecentTransactions = () =>
  api.get("/dashboard/recent-transactions").then((r) => r.data);

export const fetchFriendBalances = () =>
  api.get("/dashboard/friend-balances").then((r) => r.data);

export const fetchChartData = () =>
  api.get("/dashboard/chart-data").then((r) => r.data);

export const fetchAnalytics = (params, { signal } = {}) =>
  api.get("/dashboard/analytics", { params, signal }).then((r) => r.data);

export const fetchAnalyticsCsv = (params) =>
  api.get("/dashboard/analytics/export.csv", {
    params,
    responseType: "blob",
  }).then((r) => r.data);
