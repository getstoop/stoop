import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { IdentityKind } from "@stoop/gen/stoop/access/v1/access_pb";
import { MemberSchema } from "@stoop/gen/stoop/chat/v1/member_pb";
import { SpaceRole } from "@stoop/gen/stoop/chat/v1/space_pb";
import type { ServerEvent } from "@stoop/gen/stoop/realtime/v1/realtime_pb";
import { describe, expect, it } from "vitest";
import { OFFLINE } from "../../realtime/presence";
import {
  afterAnswer,
  memberRowLabel,
  memberSections,
  membersView,
  NO_LIST,
  roleBadge,
  shownRoster,
  staleAfter,
} from "./memberRules";

const member = (userId: string, more: MessageInitShape<typeof MemberSchema> = {}) =>
  create(MemberSchema, { userId, username: userId, role: SpaceRole.MEMBER, ...more });
const bot = (userId: string) => member(userId, { kind: IdentityKind.BOT, role: SpaceRole.BOT });

describe("afterAnswer", () => {
  it("holds the members answered, in the order given", () => {
    const held = afterAnswer(NO_LIST, { members: [member("bea"), member("ada")] });
    expect(held.members?.map((each) => each.userId)).toEqual(["bea", "ada"]);
    expect(held.failure).toBeNull();
  });

  it("holds the failure when there is no list to show", () => {
    expect(afterAnswer(NO_LIST, { failure: "failed" })).toEqual({ members: null, failure: "failed" });
  });

  it("keeps a list already shown when a later request can't reach the server", () => {
    const shown = { members: [member("ada")], failure: null };
    expect(afterAnswer(shown, { failure: "failed" })).toBe(shown);
  });

  it("drops the list when the sign-in has ended or the channel has gone", () => {
    const shown = { members: [member("ada")], failure: null };
    expect(afterAnswer(shown, { failure: "ended" })).toEqual({ members: null, failure: "ended" });
    expect(afterAnswer(shown, { failure: "gone" })).toEqual({ members: null, failure: "gone" });
  });

  it("recovers from a failure with the next answer", () => {
    const next = afterAnswer({ members: null, failure: "failed" }, { members: [member("ada")] });
    expect(next.failure).toBeNull();
    expect(next.members).toHaveLength(1);
  });
});

describe("membersView", () => {
  const shown = { members: [member("ada")], failure: null };

  it("says the channel's own loss before anything of the list's", () => {
    expect(membersView("gone", true, shown)).toBe("gone");
    expect(membersView("ended", true, { members: null, failure: "failed" })).toBe("ended");
  });

  it("says why there is no list", () => {
    expect(membersView(null, true, { members: null, failure: "failed" })).toBe("failed");
  });

  it("is the skeleton until the channel and the list are both in", () => {
    expect(membersView(null, false, NO_LIST)).toBe("loading");
    expect(membersView(null, true, NO_LIST)).toBe("loading");
    expect(membersView(null, false, shown)).toBe("loading");
  });

  it("is the list once both are", () => {
    expect(membersView(null, true, shown)).toBe("list");
  });
});

describe("staleAfter", () => {
  const payload = (inner: unknown) => inner as ServerEvent["payload"];
  const stale = (inner: unknown, closed = false) => staleAfter(payload(inner), "space", "general", closed);

  it("asks again after a reconnect", () => {
    expect(stale({ case: "ready", value: {} })).toBe(true);
  });

  it("asks again when someone joins or leaves the space, or their role or profile changes", () => {
    for (const kind of ["memberJoined", "memberRoleChanged", "memberUpdated", "memberRemoved"]) {
      expect(stale({ case: kind, value: { spaceId: "space", userId: "ada" } })).toBe(true);
      expect(stale({ case: kind, value: { spaceId: "other", userId: "ada" } })).toBe(false);
    }
  });

  it("asks again when someone joins or leaves a private channel", () => {
    for (const kind of ["channelMemberJoined", "channelMemberLeft"]) {
      expect(stale({ case: kind, value: { channelId: "general", userId: "ada" } }, true)).toBe(true);
      expect(stale({ case: kind, value: { channelId: "other", userId: "ada" } }, true)).toBe(false);
      // A public channel lists the space's members.
      expect(stale({ case: kind, value: { channelId: "general", userId: "ada" } }, false)).toBe(false);
    }
  });

  it("never asks again for presence, or for anything else", () => {
    expect(stale({ case: "presenceChanged", value: { userId: "ada", online: true } }, true)).toBe(false);
    expect(stale({ case: "doNotDisturbChanged", value: {} }, true)).toBe(false);
    expect(stale({ case: "messageCreated", value: { channelId: "general" } }, true)).toBe(false);
  });
});

describe("memberSections", () => {
  const members = [member("ada"), member("bea"), member("casey"), bot("kuma")];

  it("groups as web does, in web's order and words, with each group's count", () => {
    const sections = memberSections(members, { ada: { dnd: false, mobile: false }, casey: { dnd: true, mobile: false } });
    expect(sections.map((section) => section.title)).toEqual(["Online · 2", "Offline · 1", "Bots · 1"]);
    expect(sections.map((section) => section.data.map((each) => each.userId))).toEqual([
      ["ada", "casey"],
      ["bea"],
      ["kuma"],
    ]);
  });

  it("leaves out a group of nobody", () => {
    const sections = memberSections([member("ada")], { ada: { dnd: false, mobile: true } });
    expect(sections.map((section) => section.key)).toEqual(["online"]);
  });

  it("has nobody online before the socket has said who is", () => {
    const sections = memberSections(members, undefined);
    expect(sections.map((section) => section.title)).toEqual(["Offline · 3", "Bots · 1"]);
  });

  it("never lists a bot as online", () => {
    const sections = memberSections([bot("kuma")], { kuma: { dnd: false, mobile: false } });
    expect(sections.map((section) => section.key)).toEqual(["bots"]);
  });
});

describe("shownRoster", () => {
  const live = { ada: { dnd: false, mobile: false } };
  const held = { bea: { dnd: false, mobile: false } };

  it("is the socket's while it has one", () => {
    expect(shownRoster(live, held)).toBe(live);
    expect(shownRoster(live, undefined)).toBe(live);
  });

  it("is the last one known while the socket has none", () => {
    expect(shownRoster(undefined, held)).toBe(held);
  });

  it("is none before any has been known", () => {
    expect(shownRoster(undefined, undefined)).toBeUndefined();
  });

  it("keeps the groups and counts through a dropped socket", () => {
    const members = [member("ada"), member("bea")];
    const before = memberSections(members, shownRoster(live, undefined));
    const during = memberSections(members, shownRoster(undefined, live));
    expect(during).toEqual(before);
    expect(during.map((section) => section.title)).toEqual(["Online · 1", "Offline · 1"]);
  });

  it("takes an empty roster as known: nobody is online", () => {
    expect(shownRoster({}, held)).toEqual({});
  });
});

describe("roleBadge", () => {
  it("names the role of anyone who is not a plain member, in web's words", () => {
    expect(roleBadge(member("ada", { role: SpaceRole.OWNER }))).toBe("owner");
    expect(roleBadge(member("ada", { role: SpaceRole.ADMIN }))).toBe("admin");
    expect(roleBadge(member("ada"))).toBe("");
  });

  it("names a bot's role", () => {
    expect(roleBadge(bot("kuma"))).toBe("Bot");
  });
});

describe("memberRowLabel", () => {
  const online = { online: true, dnd: false, mobile: false };

  it("says the name, handle and presence", () => {
    expect(memberRowLabel(member("ada", { displayName: "Ada W." }), false, online)).toBe("Ada W., @ada, online");
    expect(memberRowLabel(member("ada"), false, OFFLINE)).toBe("ada, @ada, offline");
  });

  it("says the role of anyone who is not a plain member", () => {
    expect(memberRowLabel(member("ada", { role: SpaceRole.OWNER }), false, online)).toBe("ada, @ada, owner, online");
  });

  it("marks the reader's own row", () => {
    expect(memberRowLabel(member("ada", { displayName: "Ada W." }), true, online)).toBe("Ada W., you, @ada, online");
  });

  it("says do not disturb and online on mobile as the dot's label does", () => {
    expect(memberRowLabel(member("ada"), false, { online: true, dnd: true, mobile: true })).toBe(
      "ada, @ada, do not disturb",
    );
    expect(memberRowLabel(member("ada"), false, { online: true, dnd: false, mobile: true })).toBe(
      "ada, @ada, online on mobile",
    );
  });

  it("leaves presence out while it isn't known", () => {
    expect(memberRowLabel(member("ada"), false, undefined)).toBe("ada, @ada");
  });

  it("says a bot is one, once, and gives it no presence", () => {
    expect(memberRowLabel(bot("kuma"), false, OFFLINE)).toBe("kuma, @kuma, Bot");
    // A bot's member record from before the Bot role still reads as one.
    const older = member("kuma", { kind: IdentityKind.BOT });
    expect(memberRowLabel(older, false, OFFLINE)).toBe("kuma, @kuma, Bot");
  });
});
