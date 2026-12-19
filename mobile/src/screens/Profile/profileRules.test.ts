import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError } from "@connectrpc/connect";
import { IdentityKind, Permission } from "@stoop/gen/stoop/access/v1/access_pb";
import { InstanceRole, PublicProfileSchema, UserSchema } from "@stoop/gen/stoop/auth/v1/auth_pb";
import { MemberSchema } from "@stoop/gen/stoop/chat/v1/member_pb";
import { MessageAuthorSchema } from "@stoop/gen/stoop/chat/v1/message_pb";
import { SpaceSchema } from "@stoop/gen/stoop/chat/v1/space_pb";
import { BotAccessSchema } from "@stoop/gen/stoop/integrations/v1/bot_pb";
import type { ServerEvent } from "@stoop/gen/stoop/realtime/v1/realtime_pb";
import { describe, expect, it } from "vitest";
import { OFFLINE } from "../../realtime/presence";
import {
  afterFailure,
  botView,
  isServerAdmin,
  lastActiveWords,
  NOTHING_YET,
  offersMessage,
  presenceWords,
  profileFailure,
  staleAfter,
} from "./profileRules";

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

describe("lastActiveWords", () => {
  // Late morning on 15 June 2026, the reader's local time.
  const now = new Date(2026, 5, 15, 11, 0);
  const daysBefore = (days: number, hour = 12) => new Date(2026, 5, 15 - days, hour, 0);

  it("counts the reader's calendar days, not hours", () => {
    expect(lastActiveWords(new Date(2026, 5, 15, 0, 5), now)).toBe("Active today");
    expect(lastActiveWords(new Date(2026, 5, 15, 13, 0), now)).toBe("Active today");
    expect(lastActiveWords(new Date(2026, 5, 14, 23, 55), now)).toBe("Active yesterday");
    expect(lastActiveWords(new Date(2026, 5, 14, 0, 5), now)).toBe("Active yesterday");
  });

  it("says days up to six, then weeks", () => {
    expect(lastActiveWords(daysBefore(2), now)).toBe("Active 2 days ago");
    expect(lastActiveWords(daysBefore(6), now)).toBe("Active 6 days ago");
    expect(lastActiveWords(daysBefore(7), now)).toBe("Active 1 week ago");
    expect(lastActiveWords(daysBefore(13), now)).toBe("Active 1 week ago");
    expect(lastActiveWords(daysBefore(14), now)).toBe("Active 2 weeks ago");
    expect(lastActiveWords(daysBefore(29), now)).toBe("Active 4 weeks ago");
  });

  it("says months from thirty days, then over a year", () => {
    expect(lastActiveWords(daysBefore(30), now)).toBe("Active 1 month ago");
    expect(lastActiveWords(daysBefore(59), now)).toBe("Active 1 month ago");
    expect(lastActiveWords(daysBefore(60), now)).toBe("Active 2 months ago");
    expect(lastActiveWords(daysBefore(364), now)).toBe("Active 12 months ago");
    expect(lastActiveWords(daysBefore(365), now)).toBe("Active over a year ago");
    expect(lastActiveWords(daysBefore(1000), now)).toBe("Active over a year ago");
  });
});

describe("botView", () => {
  const home = { space: create(SpaceSchema, { id: "s1", name: "Test" }), member: create(MemberSchema, {}) };
  const lab = { space: create(SpaceSchema, { id: "s2", name: "Home lab" }), member: create(MemberSchema, {}) };
  const rows = [home, lab];
  const admin = (init: MessageInitShape<typeof BotAccessSchema>) =>
    create(BotAccessSchema, { creator: create(MessageAuthorSchema, { username: "casey", displayName: "Casey" }), ...init });
  const tokens = {
    spaceId: "s1",
    permissions: [Permission.SPACE_READ, Permission.MESSAGES_READ, Permission.MESSAGES_POST],
  };

  it("adds nothing for a member, whose answer is empty, or before it loads", () => {
    for (const access of [undefined, create(BotAccessSchema, {})]) {
      expect(botView(access, "Deploy bot", rows)).toEqual({
        state: "active",
        notice: "",
        by: undefined,
        spaces: {},
      });
    }
  });

  it("says what it may do in each space an admin oversees", () => {
    const view = botView(admin({ spaces: [tokens, { spaceId: "s2", permissions: [] }] }), "Deploy bot", rows);
    expect(view.state).toBe("active");
    expect(view.notice).toBe("");
    expect(view.by).toBe("Casey");
    expect(view.spaces.s1).toEqual({ may: "Read messages, Post messages" });
    expect(view.spaces.s2).toEqual({ may: "Nothing yet. It has no token for Home lab." });
  });

  it("leaves out a space the reader does not share", () => {
    const view = botView(admin({ spaces: [{ ...tokens, spaceId: "elsewhere" }] }), "Deploy bot", rows);
    expect(view.spaces).toEqual({});
  });

  it("tells a stopped bot with its access still shown", () => {
    const view = botView(admin({ stopped: true, spaces: [tokens] }), "Deploy bot", rows);
    expect(view.state).toBe("stopped");
    expect(view.notice).toBe("Deploy bot is deactivated.");
    expect(view.spaces.s1?.may).toBe("Read messages, Post messages");
  });

  it("tells a deactivated bot for good, with no access shown", () => {
    const view = botView(
      admin({ deactivatedAt: timestampFromDate(new Date("2026-12-01")), spaces: [tokens] }),
      "Deploy bot",
      rows,
    );
    expect(view.state).toBe("deactivated");
    expect(view.notice).toBe("Deploy bot is deactivated. It can't act again; its messages stay.");
    expect(view.by).toBe("Casey");
    expect(view.spaces).toEqual({});
  });
});

describe("offersMessage", () => {
  const profile = (init: MessageInitShape<typeof PublicProfileSchema>) => create(PublicProfileSchema, init);

  it("offers Message to someone still here, and Your notes on your own", () => {
    expect(offersMessage(profile({ id: "ada" }), false)).toBe(true);
    expect(offersMessage(profile({ id: "me" }), true)).toBe(true);
  });

  it("offers nothing to start with a bot or a deactivated account", () => {
    expect(offersMessage(profile({ id: "bot", kind: IdentityKind.BOT }), false)).toBe(false);
    expect(offersMessage(profile({ id: "alan", deactivated: true }), false)).toBe(false);
  });
});
