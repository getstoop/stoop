import { describe, expect, it } from "vitest";
import { type FollowedLink, followedLinkFrom } from "./followedLink";

const channelId = "c1";
const open = (search: { m?: string; t?: string; at?: string } = {}) =>
  followedLinkFrom(null, { channelId, ...search });
const next = (
  before: FollowedLink,
  search: { m?: string; t?: string; at?: string } = {},
) => followedLinkFrom(before, { channelId, ...search });

describe("followedLinkFrom", () => {
  it("opens a channel with no link as itself", () => {
    expect(open()).toMatchObject({ jump: null, reveal: 0, backdrop: false });
  });

  it("lands a channel a thread's link opens on the root, as its backdrop", () => {
    const link = open({ t: "root", m: "reply" });
    expect(link.jump).toMatchObject({ id: "root", quiet: false });
    expect(link).toMatchObject({ reveal: 0, backdrop: true });
  });

  it("keeps the landing once the link has left the address", () => {
    const link = open({ t: "root" });
    const after = next(link);
    expect(after.jump).toBe(link.jump);
    expect(after.backdrop).toBe(true);
    expect(next(after)).toBe(after);
  });

  it("moves nothing for a thread's link to the channel on the page", () => {
    const link = open();
    const first = next(link, { t: "root" });
    expect(first).toMatchObject({ jump: null, backdrop: false });
    const again = next(next(first), { t: "root" });
    expect(again).toMatchObject({ jump: null, backdrop: false });
  });

  it("stays a backdrop when another of its threads is linked", () => {
    const link = open({ t: "root" });
    const other = next(next(link), { t: "other" });
    expect(other.jump).toBe(link.jump);
    expect(other.backdrop).toBe(true);
  });

  it("lands on a message's link each time, and is no backdrop then", () => {
    const first = next(next(open({ t: "root" })), { m: "m1" });
    expect(first.jump?.id).toBe("m1");
    expect(first.reveal).toBe(first.jump?.visit);
    expect(first.backdrop).toBe(false);
    const second = next(next(first), { m: "m1" });
    expect(second.jump?.visit).toBeGreaterThan(first.jump?.visit ?? 0);
  });

  it("is quiet for a place kept", () => {
    const link = open({ at: "m1" });
    expect(link.jump).toMatchObject({ id: "m1", quiet: true });
    expect(link).toMatchObject({ reveal: 0, backdrop: false });
  });

  it("forgets the link when the page goes to another channel", () => {
    const other = followedLinkFrom(open({ t: "root" }), { channelId: "c2" });
    expect(other).toMatchObject({ jump: null, backdrop: false });
    expect(next(other)).toMatchObject({ jump: null, backdrop: false });
  });
});
