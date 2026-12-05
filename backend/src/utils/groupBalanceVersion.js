import Group from "../models/Group.model.js";

export const incrementGroupBalanceVersion = async (groupId, session) => {
  if (!session) {
    throw new Error("MongoDB session is required to increment group balance versions");
  }

  // This write is the transaction conflict token for leaveGroup and group expense creation.
  const result = await Group.updateOne(
    { _id: groupId },
    { $inc: { balanceVersion: 1 } },
    { session }
  );

  if (result.matchedCount !== 1) {
    throw new Error(`Group ${groupId} not found while updating its balance token`);
  }
};
