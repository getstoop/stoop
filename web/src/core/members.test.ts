import { describe, expect, it } from "vitest";
import { IdentityKind } from "../gen/stoop/access/v1/access_pb";
import type { Member } from "../gen/stoop/chat/v1/member_pb";
import {
  channelPeople,
  MEMBER_GROUP_LABELS,
  MEMBER_GROUPS,
  matches,
  memberGroupHeading,
  memberName,
  splitMembers,
} from "./members";

const member = (userId: string, username: string, displayName = ""): Member =>
  ({ userId, username, displayName }) as Member;
const bot = (userId: string, username: string): Member =>
  ({ userId, username, displayName: "", kind: IdentityKind.BOT }) as Member;

describe("memberName", () => {
  it("prefers the display name", () => {
    expect(memberName(member("1", "ada", "Ada W."))).toBe("Ada W.");
  });

  it("falls back to the username when there is no display name", () => {
    expect(memberName(member("1", "ada"))).toBe("ada");
  });
});

describe("matches", () => {
  it("matches either name, case-insensitively", () => {
    const ada = member("1", "ada", "Ada W.");
    expect(matches(ada, "ad")).toBe(true);
    expect(matches(ada, "w.")).toBe(true);
    expect(matches(ada, "bea")).toBe(false);
  });

  // The caller lowercases the needle; a caller that forgets gets no match
  // rather than a crash.
  it("takes the needle already lowercased", () => {
    expect(matches(member("1", "ada"), "ADA")).toBe(false);
  });
});

describe("channelPeople", () => {
  const members = [
    member("1", "ada"),
    member("2", "bea"),
    member("3", "casey"),
  ];

  it("lists the channel's people in the order they were added", () => {
    expect(
      channelPeople(members, ["3", "1"]).map((each) => each.username),
    ).toEqual(["casey", "ada"]);
  });

  it("leaves out an id the space's members do not hold", () => {
    expect(
      channelPeople(members, ["2", "gone"]).map((each) => each.username),
    ).toEqual(["bea"]);
  });

  it("lists nobody for a channel with no ids", () => {
    expect(channelPeople(members, [])).toEqual([]);
  });
});

describe("splitMembers", () => {
  const members = [
    member("1", "ada", "Ada W."),
    member("2", "bea"),
    member("3", "casey"),
  ];
  const online = new Set(["1", "3"]);

  it("splits on presence and keeps the server's order", () => {
    const { online: on, offline } = splitMembers(members, online, "");
    expect(on.map((each) => each.username)).toEqual(["ada", "casey"]);
    expect(offline.map((each) => each.username)).toEqual(["bea"]);
  });

  it("narrows both groups to the search", () => {
    const { online: on, offline } = splitMembers(members, online, "ada");
    expect(on.map((each) => each.username)).toEqual(["ada"]);
    expect(offline.map((each) => each.username)).toEqual([]);
  });

  it("matches a substring anywhere in the name, not just the start", () => {
    const { online: on, offline } = splitMembers(members, online, "e");
    expect(on.map((each) => each.username)).toEqual(["casey"]);
    expect(offline.map((each) => each.username)).toEqual(["bea"]);
  });

  it("ignores surrounding whitespace and case in the query", () => {
    expect(splitMembers(members, online, "  ADA ").online).toHaveLength(1);
  });

  it("treats a whitespace-only query as no search", () => {
    expect(splitMembers(members, online, "   ").online).toHaveLength(2);
  });

  it("puts everyone offline when nobody is present", () => {
    const { online: on, offline } = splitMembers(members, new Set(), "");
    expect(on).toEqual([]);
    expect(offline).toHaveLength(3);
  });

  // A bot holds no socket, so it is never online and never "offline"
  // either: it has its own group, which a search still looks through.
  it("keeps bots in their own group, whatever presence says", () => {
    const withBot = [...members, bot("4", "uptime_kuma")];
    const {
      online: on,
      offline,
      bots,
    } = splitMembers(withBot, new Set(["1", "4"]), "");
    expect(on.map((each) => each.username)).toEqual(["ada"]);
    expect(offline.map((each) => each.username)).toEqual(["bea", "casey"]);
    expect(bots.map((each) => each.username)).toEqual(["uptime_kuma"]);
    expect(splitMembers(withBot, new Set(), "kuma").bots).toHaveLength(1);
    expect(splitMembers(withBot, new Set(), "ada").bots).toEqual([]);
  });
});

describe("the groups' headings", () => {
  it("lists online, then offline, then bots", () => {
    expect(MEMBER_GROUPS.map((group) => MEMBER_GROUP_LABELS[group])).toEqual([
      "Online",
      "Offline",
      "Bots",
    ]);
  });

  it("says the label and how many", () => {
    expect(memberGroupHeading("Online", 4)).toBe("Online · 4");
  });
});
