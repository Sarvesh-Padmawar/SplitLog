import { asyncHandler } from "../../utils/asyncHandler.js";
import { fetchAnalytics } from "./analytics.service.js";

export const getAnalytics = asyncHandler(async (req, res) => {
  const analytics = await fetchAnalytics({
    userId: req.user,
    query: req.analyticsQuery,
  });
  return res.status(200).json(analytics);
});
