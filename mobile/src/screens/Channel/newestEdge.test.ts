import { describe, expect, it } from "vitest";
import { clears, readOfPlace } from "../../notifications/clear";
import type { NotificationData } from "../../notifications/content";
import { AT_LATEST, markable } from "./markable";
import { broughtIntoView, edgeAt, edgeEvents, type Followed, followArrival, isAway } from "./newestEdge";

const mention = (messageId: string): NotificationData => ({
  serverId: "a",
  itemId: `i-${messageId}`,
  kind: 1,
  spaceId: "space",
  channelId: "general",
  threadRootId: "",
  messageId,
});

describe("a list's newest edge", () => {
  it("is at it with no scroll event yet", () => {
    expect(isAway(edgeAt("c/1", 0), "c/1")).toBe(false);
  });

  it("goes by the last scroll event alone", () => {
    expect(isAway(edgeAt("c/1", AT_LATEST + 1), "c/1")).toBe(true);
    expect(isAway(edgeAt("c/1", AT_LATEST), "c/1")).toBe(false);
    expect(isAway(edgeAt("c/1", 0), "c/1")).toBe(false);
  });

  // A replaced range is a list mounted afresh, at its newest edge.
  it("is not away for a list mounted since", () => {
    expect(isAway(edgeAt("c/1", 900), "c/2")).toBe(false);
  });
});

// What the screens read and clear, as their list scrolls: the channel's
// and the thread's (markable over `!away`).
describe("reads after opening", () => {
  const place = { serverId: "a", channelId: "general" };
  const pass = (offset: number, newestId: string) =>
    markable(newestId, true, !isAway(edgeAt("c/1", offset), "c/1"));

  it("reads at opening, as before, the list at its newest edge", () => {
    expect(pass(0, "m8")).toBe("m8");
  });

  it("neither reads nor clears an arrival while scrolled up", () => {
    const markTo = pass(400, "m9");
    expect(markTo).toBe("");
    expect(clears(readOfPlace({ ...place, drawnTo: markTo }), mention("m9"))).toBe(false);
  });

  it("reads it, and clears its notification, back at the edge", () => {
    const markTo = pass(20, "m9");
    expect(markTo).toBe("m9");
    expect(clears(readOfPlace({ ...place, drawnTo: markTo }), mention("m9"))).toBe(true);
  });
});

describe("the list's scroll callbacks", () => {
  const at = (y: number) => ({ nativeEvent: { contentOffset: { y } } });

  // The frame back at the edge dropped: where the drag or the fling came
  // to rest still says so.
  it("report every frame and where the list comes to rest", () => {
    const offsets: number[] = [];
    const events = edgeEvents((offset) => offsets.push(offset));
    events.onScroll(at(120));
    events.onScrollEndDrag(at(40));
    events.onMomentumScrollEnd(at(0));
    expect(offsets).toEqual([120, 40, 0]);
    expect(isAway(edgeAt("c/1", offsets[offsets.length - 1]), "c/1")).toBe(false);
  });
});

// An arrival while the list is at its edge: followed there (by the screen
// on Android, by the list's own slide on iOS), and read from the render
// after the follow was issued, on either platform.
describe("following an arrival", () => {
  const NONE: Followed = { mount: "", newest: "" };
  const opened: Followed = { mount: "c/1", newest: "m8" };

  // Opening reads as before: the list is where its first rows are.
  it("takes a list's first rows as in view, with no scroll", () => {
    expect(broughtIntoView(NONE, "c/1", "m8")).toBe(true);
    expect(followArrival(NONE, "c/1", "m8", false)).toEqual({ followed: opened, follow: false });
    // A replaced range is a list of its own.
    expect(broughtIntoView(opened, "c/2", "m3")).toBe(true);
    expect(followArrival(opened, "c/2", "m3", false).follow).toBe(false);
  });

  // At 37 to 79 points up the platform did not follow on Android.
  it("follows an arrival at the edge, and reads only after the follow", () => {
    expect(broughtIntoView(opened, "c/1", "m9")).toBe(false);
    const step = followArrival(opened, "c/1", "m9", false);
    expect(step.follow).toBe(true);
    expect(broughtIntoView(step.followed, "c/1", "m9")).toBe(true);
  });

  it("neither follows nor reads an arrival while away", () => {
    const step = followArrival(opened, "c/1", "m9", true);
    expect(step).toEqual({ followed: opened, follow: false });
    expect(broughtIntoView(step.followed, "c/1", "m9")).toBe(false);
  });

  // Back within the band by hand: the list comes the rest of the way.
  it("follows on to the edge when the reader comes back", () => {
    const step = followArrival(opened, "c/1", "m9", false);
    expect(step.follow).toBe(true);
  });

  it("does nothing more once followed", () => {
    expect(followArrival(opened, "c/1", "m8", false)).toEqual({ followed: opened, follow: false });
  });
});
