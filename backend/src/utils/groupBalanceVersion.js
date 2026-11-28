import Group from "../models/Group.model.js";

export const incrementGroupBalanceVersion = async (groupId, session) => {
  if (!session) {
    throw new Error("MongoDB session is required to increment group balance versions");
  }

  const result = await Group.updateOne(
    { _id: groupId },
    { $inc: { balanceVersion: 1 } },
    { session }
  );

  if (result.matchedCount !== 1) {
    throw new Error(`Group ${groupId} not found while invalidating balances`);
  }

  const group = await Group.findById(groupId)
    .select("balanceVersion")
    .session(session);
  if (!group) {
    throw new Error(`Group ${groupId} not found while reading balance version`);
  }

  return group.balanceVersion ?? 0;
};

export const logGroupBalanceInvalidation = (groupId, balanceVersion) => {
  console.info(
    `[Group Balance Cache] INVALIDATED group:${groupId} v${balanceVersion}`
  );
};
