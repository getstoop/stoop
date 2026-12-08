import { Permission } from "@stoop/gen/stoop/access/v1/access_pb";
import type { Space } from "@stoop/gen/stoop/chat/v1/space_pb";
import { describe, expect, it } from "vitest";
import { reportsLabel, spaceActions } from "./spaceActionRules";

const space = (...myPermissions: Permission[]) => ({ myPermissions }) as Space;

describe("spaceActions", () => {
  it("gives everyone Copy link and Mute", () => {
    expect(spaceActions(space())).toEqual(["copyLink", "mute"]);
  });

  it("puts Invite people first for those who may make invites", () => {
    expect(spaceActions(space(Permission.INVITES_CREATE))).toEqual(["invite", "copyLink", "mute"]);
  });

  it("puts Reports last for a moderator", () => {
    expect(spaceActions(space(Permission.MESSAGES_MODERATE))).toEqual(["copyLink", "mute", "reports"]);
  });

  it("holds all four for someone who may do both", () => {
    expect(spaceActions(space(Permission.INVITES_CREATE, Permission.MESSAGES_MODERATE))).toEqual([
      "invite",
      "copyLink",
      "mute",
      "reports",
    ]);
  });
});

describe("reportsLabel", () => {
  it("says how many are open", () => {
    expect(reportsLabel(3)).toBe("Reports, 3 open");
  });

  it("says only Reports with none open", () => {
    expect(reportsLabel(0)).toBe("Reports");
  });
});
