import { Permission } from "@stoop/gen/stoop/access/v1/access_pb";
import type { Space } from "@stoop/gen/stoop/chat/v1/space_pb";
import { describe, expect, it } from "vitest";
import { eventsLabel, reportsLabel, spaceActions } from "./spaceActionRules";

const space = (...myPermissions: Permission[]) => ({ myPermissions }) as Space;

describe("spaceActions", () => {
  it("gives everyone Copy link, Mute and Events", () => {
    expect(spaceActions(space())).toEqual(["copyLink", "mute", "events"]);
  });

  it("puts Invite people first for those who may make invites", () => {
    expect(spaceActions(space(Permission.INVITES_CREATE))).toEqual(["invite", "copyLink", "mute", "events"]);
  });

  it("puts Reports last, after Events, for a moderator", () => {
    expect(spaceActions(space(Permission.MESSAGES_MODERATE))).toEqual(["copyLink", "mute", "events", "reports"]);
  });

  it("holds all five for someone who may do both", () => {
    expect(spaceActions(space(Permission.INVITES_CREATE, Permission.MESSAGES_MODERATE))).toEqual([
      "invite",
      "copyLink",
      "mute",
      "events",
      "reports",
    ]);
  });
});

describe("eventsLabel", () => {
  it("says how many happening now the reader is going to", () => {
    expect(eventsLabel(1)).toBe("Events, 1 happening now that you're going to");
  });

  it("says only Events with none", () => {
    expect(eventsLabel(0)).toBe("Events");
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
