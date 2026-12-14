import { describe, expect, it } from "vitest";
import { Permission } from "../gen/stoop/access/v1/access_pb";
import {
  BOT_PERMISSION_GROUPS,
  BOT_PERMISSION_OPTIONS,
  botMayText,
  botPermissionLabels,
  botPermissionsFor,
  toggleBotPermission,
} from "./botPermissions";

describe("the options a bot's token is offered", () => {
  const offered = new Set(BOT_PERMISSION_OPTIONS.flatMap((o) => o.permissions));

  it("are exactly what the server lets a bot token carry", () => {
    expect(offered).toEqual(
      new Set([
        Permission.SPACE_READ,
        Permission.MESSAGES_READ,
        Permission.MESSAGES_POST,
        Permission.MESSAGES_POST_ANNOUNCEMENTS,
        Permission.MESSAGES_NOTIFY_ENTIRE_CHANNEL,
        Permission.VOICE_JOIN,
        Permission.MESSAGES_REPORT,
        Permission.MESSAGES_MODERATE,
        Permission.MEMBERS_MANAGE,
        Permission.CHANNELS_MANAGE,
        Permission.SPACE_MANAGE,
      ]),
    );
  });

  it("never include invites or the owner's actions", () => {
    for (const p of [
      Permission.INVITES_CREATE,
      Permission.INVITES_MANAGE,
      Permission.SPACE_TRANSFER,
      Permission.SPACE_DELETE,
    ]) {
      expect(offered.has(p)).toBe(false);
    }
  });

  it("fall in the four groups, in order", () => {
    expect(BOT_PERMISSION_GROUPS.map((g) => g.label)).toEqual([
      "Reading",
      "Posting",
      "Reporting",
      "Moderation and management",
    ]);
    const keysOf = (group: string) =>
      BOT_PERMISSION_OPTIONS.filter((o) => o.group === group).map((o) => o.key);
    expect(keysOf("reading")).toEqual(["read"]);
    expect(keysOf("posting")).toEqual([
      "post",
      "announcements",
      "entire-channel",
      "voice",
    ]);
    expect(keysOf("reporting")).toEqual(["report"]);
    expect(keysOf("manage")).toEqual([
      "moderate",
      "members",
      "channels",
      "space",
    ]);
  });

  it("say what each needs", () => {
    const needs = Object.fromEntries(
      BOT_PERMISSION_OPTIONS.filter((o) => o.needs).map((o) => [
        o.key,
        o.needs,
      ]),
    );
    expect(needs).toEqual({
      announcements: "post",
      report: "read",
      moderate: "post",
    });
    for (const option of BOT_PERMISSION_OPTIONS.filter((o) => o.needs)) {
      const needed = BOT_PERMISSION_OPTIONS.find((o) => o.key === option.needs);
      expect(option.hint).toContain(`needs ${needed?.label}`);
    }
  });

  it("name the space in what moderation and management allow", () => {
    for (const option of BOT_PERMISSION_OPTIONS.filter(
      (o) => o.group === "manage",
    )) {
      expect(option.consequence?.("Test")).toContain("Test");
    }
  });

  it("read members as removing and banning", () => {
    expect(BOT_PERMISSION_OPTIONS.find((o) => o.key === "members")?.label).toBe(
      "Remove and ban members",
    );
  });
});

describe("toggleBotPermission", () => {
  it("ticks what an option needs along with it", () => {
    expect(toggleBotPermission([], "announcements", true)).toEqual([
      "post",
      "announcements",
    ]);
    expect(toggleBotPermission([], "report", true)).toEqual(["read", "report"]);
    expect(toggleBotPermission([], "moderate", true)).toEqual([
      "post",
      "moderate",
    ]);
  });

  it("unticks what needs an option along with it", () => {
    expect(
      toggleBotPermission(["post", "announcements"], "post", false),
    ).toEqual([]);
    expect(
      toggleBotPermission(["read", "report", "post"], "read", false),
    ).toEqual(["post"]);
    expect(
      toggleBotPermission(["post", "announcements", "moderate"], "post", false),
    ).toEqual([]);
  });

  it("leaves what is needed ticked when a dependant goes", () => {
    expect(
      toggleBotPermission(["post", "announcements"], "announcements", false),
    ).toEqual(["post"]);
  });

  it("starts from nothing and keeps the list's order", () => {
    expect(toggleBotPermission(["space"], "read", true)).toEqual([
      "read",
      "space",
    ]);
  });
});

describe("botPermissionsFor", () => {
  it("is every permission behind the ticks, once", () => {
    expect(botPermissionsFor(["read", "report"])).toEqual([
      Permission.SPACE_READ,
      Permission.MESSAGES_READ,
      Permission.MESSAGES_REPORT,
    ]);
    expect(botPermissionsFor([])).toEqual([]);
  });
});

describe("what a token says it may do", () => {
  it("names each option in the list's order", () => {
    expect(
      botMayText([
        Permission.MESSAGES_POST_ANNOUNCEMENTS,
        Permission.MESSAGES_READ,
        Permission.MESSAGES_POST,
        Permission.SPACE_READ,
      ]),
    ).toBe("Read messages, Post messages, Post in announcement channels");
  });

  it("names a permission no option covers rather than drop it", () => {
    expect(botPermissionLabels([Permission.MESSAGES_READ])).toEqual([
      "messages read",
    ]);
  });

  it("says nothing for nothing", () => {
    expect(botMayText([])).toBe("");
  });
});
