import User from "../models/User.model.js";

/**
 * Increments dashboard summary versions for affected users.
 *
 * Must be called inside an active MongoDB transaction.
 */
export const incrementDashboardVersions = async (userIds, session) => {
  if (!session) {
    throw new Error(
      "MongoDB session is required to increment dashboard versions"
    );
  }

  const uniqueUserIds = [
    ...new Set(
      userIds
        .filter(Boolean)
        .map((id) => id.toString())
    ),
  ];

  if (uniqueUserIds.length === 0) return;

  await User.updateMany(
    { _id: { $in: uniqueUserIds } },
    { $inc: { dashboardSummaryVersion: 1 } },
    { session }
  );
};