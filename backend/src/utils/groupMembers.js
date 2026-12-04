const memberId = (member) => {
  const user = member?.user ?? member;
  const id = user?._id ?? user;
  return id?.toString?.();
};

const sameId = (left, right) =>
  memberId(left) === memberId(right);

export const memberEntry = (group, userId) =>
  group?.members?.find((member) => sameId(member, userId)) ?? null;

export const isActiveMember = (group, userId) => {
  const entry = memberEntry(group, userId);
  return entry ? entry.status === "active" : false;
};

export const activeMemberIds = (group) =>
  (group?.members ?? [])
    .filter((member) => member.status === "active")
    .map(memberId);

export const allMemberIds = (group) =>
  (group?.members ?? []).map(memberId).filter(Boolean);

export const serializeGroupMembership = (group) => {
  const plainGroup = group?.toObject ? group.toObject() : { ...group };
  const members = group?.members ?? [];
  plainGroup.members = members
    .filter((member) => member.status === "active")
    .map((member) => member.user);
  plainGroup.formerMembers = members
    .filter((member) => member.status !== "active")
    .map((member) => ({
      user: member.user,
      status: member.status,
      ...(member.status === "removed"
        ? { removedAt: member.leftAt }
        : { leftAt: member.leftAt }),
    }));
  return plainGroup;
};
