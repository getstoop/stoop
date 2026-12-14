import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError } from "@connectrpc/connect";
import { Permission } from "@stoop/gen/stoop/access/v1/access_pb";
import { InstanceRole, PublicProfileSchema, UserSchema } from "@stoop/gen/stoop/auth/v1/auth_pb";
import { MemberSchema } from "@stoop/gen/stoop/chat/v1/member_pb";
import { MessageAuthorSchema } from "@stoop/gen/stoop/chat/v1/message_pb";
import { SpaceSchema } from "@stoop/gen/stoop/chat/v1/space_pb";
import { BotAccessSchema } from "@stoop/gen/stoop/integrations/v1/bot_pb";
import type { ServerEvent } from "@stoop/gen/stoop/realtime/v1/realtime_pb";
import { describe, expect, it } from "vitest";
import { OFFLINE } from "../../realtime/presence";
import { afterFailure, botView, hookChannelIds, isServerAdmin, NOTHING_YET, presenceWords, profileFailure, staleAfter } from "./profileRules";

const person = (id: string, me: MessageInitShape<typeof UserSchema>) => ({
  profile: create(PublicProfileSchema, { id }),
  me: create(UserSchema, me),
  token: "t",
});

describe("profileFailure", () => {
  it("tells the sign-in over and nobody there from a server out of reach", () => {
    expect(profileFailure(new ConnectError("", Code.Unauthenticated))).toBe("ended");
    expect(profileFailure(new ConnectError("", Code.NotFound))).toBe("gone");
    expect(profileFailure(new ConnectError("", Code.Unavailable))).toBe("failed");
    expect(profileFailure(new Error("no network"))).toBe("failed");
  });
});

describe("afterFailure", () => {
  const shown = { person: person("ada", { id: "bea" }), failure: null };

  it("keeps a profile already shown when the server can't be reached", () => {
    expect(afterFailure(shown, "failed")).toBe(shown);
    expect(afterFailure(NOTHING_YET, "failed")).toEqual({ person: null, failure: "failed" });
  });

  it("drops it when the sign-in has ended or the person has gone", () => {
    expect(afterFailure(shown, "ended")).toEqual({ person: null, failure: "ended" });
    expect(afterFailure(shown, "gone")).toEqual({ person: null, failure: "gone" });
  });
});

describe("staleAfter", () => {
  const stale = (payload: unknown) => staleAfter(payload as ServerEvent["payload"], "ada", "me");

  it("asks again after a reconnect and when the reader's spaces change", () => {
    for (const kind of ["ready", "spaceJoined", "spaceUpdated", "spaceDeleted"]) {
      expect(stale({ case: kind, value: {} })).toBe(true);
    }
    expect(stale({ case: "memberRemoved", value: { spaceId: "s", userId: "me" } })).toBe(true);
    expect(stale({ case: "memberUpdated", value: { spaceId: "s", userId: "me" } })).toBe(false);
  });

  it("asks again when the reader's own role changes, promoted or demoted", () => {
    expect(stale({ case: "memberRoleChanged", value: { spaceId: "s", userId: "me" } })).toBe(true);
    expect(stale({ case: "memberRoleChanged", value: { spaceId: "s", userId: "someone" } })).toBe(false);
  });

  it("asks again when a channel a bot's webhook posts into is renamed or deleted, and only then", () => {
    const hooks = new Set(["c1"]);
    const asked = (payload: unknown, channels?: Set<string>) =>
      staleAfter(payload as ServerEvent["payload"], "ada", "me", channels);
    expect(asked({ case: "channelUpdated", value: { id: "c1" } }, hooks)).toBe(true);
    expect(asked({ case: "channelDeleted", value: { spaceId: "s", channelId: "c1" } }, hooks)).toBe(true);
    expect(asked({ case: "channelUpdated", value: { id: "c2" } }, hooks)).toBe(false);
    expect(asked({ case: "channelDeleted", value: { spaceId: "s", channelId: "c2" } }, hooks)).toBe(false);
    // A person's profile, or a bot with no webhook lines, has none.
    expect(asked({ case: "channelUpdated", value: { id: "c1" } })).toBe(false);
    expect(asked({ case: "channelDeleted", value: { channelId: "c1" } }, new Set())).toBe(false);
  });

  it("asks again for this person's membership or profile only", () => {
    for (const kind of ["memberJoined", "memberRoleChanged", "memberUpdated", "memberRemoved"]) {
      expect(stale({ case: kind, value: { spaceId: "s", userId: "ada" } })).toBe(true);
      expect(stale({ case: kind, value: { spaceId: "s", userId: "bea" } })).toBe(false);
    }
  });

  it("never asks again for presence", () => {
    expect(stale({ case: "presenceChanged", value: { userId: "ada", online: true } })).toBe(false);
  });
});

describe("isServerAdmin", () => {
  const shared = (instanceAdmin: boolean) => [
    { space: create(SpaceSchema, { id: "s" }), member: create(MemberSchema, { userId: "ada", instanceAdmin }) },
  ];

  it("is told of someone else by a space shared with them", () => {
    const reader = person("ada", { id: "bea", role: InstanceRole.ADMIN });
    expect(isServerAdmin(reader, shared(true))).toBe(true);
    expect(isServerAdmin(reader, shared(false))).toBe(false);
    expect(isServerAdmin(reader, [])).toBe(false);
  });

  it("is the reader's own role on their own profile", () => {
    expect(isServerAdmin(person("ada", { id: "ada", role: InstanceRole.ADMIN }), [])).toBe(true);
    expect(isServerAdmin(person("ada", { id: "ada", role: InstanceRole.MEMBER }), [])).toBe(false);
  });
});

describe("presenceWords", () => {
  it("writes the dot's label as a sentence", () => {
    expect(presenceWords(OFFLINE)).toBe("Offline");
    expect(presenceWords({ online: true, dnd: true, mobile: false })).toBe("Do not disturb");
    expect(presenceWords({ online: true, dnd: false, mobile: true })).toBe("Online on mobile");
  });
});

describe("botView", () => {
  const home = { space: create(SpaceSchema, { id: "s1", name: "Test" }), member: create(MemberSchema, {}) };
  const lab = { space: create(SpaceSchema, { id: "s2", name: "Home lab" }), member: create(MemberSchema, {}) };
  const rows = [home, lab];
  const channels = { c1: { name: "general", private: false } };
  const admin = (init: MessageInitShape<typeof BotAccessSchema>) =>
    create(BotAccessSchema, { creator: create(MessageAuthorSchema, { username: "casey", displayName: "Casey" }), ...init });
  const tokens = {
    spaceId: "s1",
    permissions: [Permission.SPACE_READ, Permission.MESSAGES_READ, Permission.MESSAGES_POST],
    webhooks: [{ channelId: "c1", name: "Build status" }],
  };

  it("adds nothing for a member, whose answer is empty, or before it loads", () => {
    for (const access of [undefined, create(BotAccessSchema, {})]) {
      expect(botView(access, {}, "Deploy bot", rows)).toEqual({
        state: "active",
        notice: "",
        by: undefined,
        spaces: {},
      });
    }
  });

  it("says what it may do and where it posts in each space an admin oversees", () => {
    const view = botView(
      admin({ spaces: [tokens, { spaceId: "s2", permissions: [], webhooks: [] }] }),
      channels,
      "Deploy bot",
      rows,
    );
    expect(view.state).toBe("active");
    expect(view.notice).toBe("");
    expect(view.by).toBe("Casey");
    expect(view.spaces.s1).toEqual({
      may: "Read messages, Post messages",
      postsInto: "#general, through the webhook “Build status”",
    });
    expect(view.spaces.s2).toEqual({ may: "Nothing yet. It has no token for Home lab.", postsInto: "" });
  });

  it("names a webhook-only bot's channel, and a channel not yet known as a channel", () => {
    const only = admin({ spaces: [{ ...tokens, permissions: [] }] });
    expect(botView(only, channels, "Deploy bot", rows).spaces.s1).toEqual({
      may: "Nothing yet. It has no token for Test.",
      postsInto: "#general, through the webhook “Build status”",
    });
    expect(botView(only, {}, "Deploy bot", rows).spaces.s1?.postsInto).toBe(
      "a channel, through the webhook “Build status”",
    );
  });

  it("leaves out a space the reader does not share", () => {
    const view = botView(admin({ spaces: [{ ...tokens, spaceId: "elsewhere" }] }), channels, "Deploy bot", rows);
    expect(view.spaces).toEqual({});
  });

  it("tells a stopped bot with its access still shown", () => {
    const view = botView(admin({ stopped: true, spaces: [tokens] }), channels, "Deploy bot", rows);
    expect(view.state).toBe("stopped");
    expect(view.notice).toBe("Deploy bot is deactivated.");
    expect(view.spaces.s1?.may).toBe("Read messages, Post messages");
  });

  it("tells a deactivated bot for good, with no access shown", () => {
    const view = botView(
      admin({ deactivatedAt: timestampFromDate(new Date("2026-12-01")), spaces: [tokens] }),
      channels,
      "Deploy bot",
      rows,
    );
    expect(view.state).toBe("deactivated");
    expect(view.notice).toBe("Deploy bot is deactivated. It can't act again; its messages stay.");
    expect(view.by).toBe("Casey");
    expect(view.spaces).toEqual({});
  });
});

describe("hookChannelIds", () => {
  it("lists the channels its webhooks post into, across spaces", () => {
    const access = create(BotAccessSchema, {
      spaces: [
        { spaceId: "s1", webhooks: [{ channelId: "c1", name: "A" }] },
        { spaceId: "s2", webhooks: [{ channelId: "c2", name: "B" }, { channelId: "c3", name: "C" }] },
        { spaceId: "s3", webhooks: [] },
      ],
    });
    expect([...hookChannelIds(access)].sort()).toEqual(["c1", "c2", "c3"]);
    expect(hookChannelIds(undefined).size).toBe(0);
  });
});
