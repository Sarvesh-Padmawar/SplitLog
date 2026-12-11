import { asyncHandler } from "../../utils/asyncHandler.js";
import { fetchAnalytics, fetchAnalyticsCsv } from "./analytics.service.js";

export const getAnalytics = asyncHandler(async (req, res) => {
  const analytics = await fetchAnalytics({
    userId: req.user,
    query: req.analyticsQuery,
  });
  return res.status(200).json(analytics);
});

export const exportAnalyticsCsv = asyncHandler(async (req, res) => {
  const csv = await fetchAnalyticsCsv({
    userId: req.user,
    query: req.analyticsQuery,
  });
  return res
    .status(200)
    .type("text/csv")
    .set("Content-Disposition", 'attachment; filename="splitlog-analytics.csv"')
    .send(csv);
});
