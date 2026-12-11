import express from "express";
import { protect } from "../auth/auth.middleware.js";
import {
  getSummary,
  getRecentTransactions,
  getFriendBalances,
  getChartData,
} from "./dashboard.controller.js";
import { getAnalytics } from "./analytics.controller.js";
import { validateAnalyticsQuery } from "./analytics.validators.js";

const router = express.Router();

router.get("/summary", protect, getSummary);
router.get("/recent-transactions", protect, getRecentTransactions);
router.get("/friend-balances", protect, getFriendBalances);
router.get("/chart-data", protect, getChartData);
router.get("/analytics", protect, validateAnalyticsQuery, getAnalytics);

export default router;
