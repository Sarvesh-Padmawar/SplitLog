import { describe, expect, it } from "vitest";
import {
  activeMemberIds,
  allMemberIds,
  isActiveMember,
  memberEntry,
} from "./groupMembers.js";

const group = {
  members: [
    { user: "active-id", status: "active" },
    { user: { _id: "left-id" }, status: "left" },
    { user: { _id: "removed-id" }, status: "removed" },
  ],
};

describe("group member helpers", () => {
  it("lists only active IDs and includes former members in all IDs", () => {
    expect(activeMemberIds(group)).toEqual(["active-id"]);
    expect(allMemberIds(group)).toEqual([
      "active-id",
      "left-id",
      "removed-id",
    ]);
  });

  it("checks active status and returns the matching embedded entry", () => {
    expect(isActiveMember(group, "active-id")).toBe(true);
    expect(isActiveMember(group, "left-id")).toBe(false);
    expect(isActiveMember(group, "unknown-id")).toBe(false);
    expect(memberEntry(group, "removed-id")).toBe(group.members[2]);
    expect(memberEntry(group, "unknown-id")).toBeNull();
  });

  it("supports populated user documents and ObjectId-like IDs", () => {
    const populatedGroup = {
      members: [
        {
          user: {
            _id: { toString: () => "populated-id" },
            name: "Former member",
          },
          status: "left",
        },
      ],
    };

    expect(allMemberIds(populatedGroup)).toEqual(["populated-id"]);
    expect(isActiveMember(populatedGroup, { toString: () => "populated-id" }))
      .toBe(false);
    expect(memberEntry(populatedGroup, "populated-id").status).toBe("left");
  });
});
