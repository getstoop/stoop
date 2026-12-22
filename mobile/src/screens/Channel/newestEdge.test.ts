import { describe, expect, it } from "vitest";
import { clears, readOfPlace } from "../../notifications/clear";
import type { NotificationData } from "../../notifications/content";
import { AT_LATEST, markable } from "./markable";
import { broughtIntoView, edgeAt, edgeEvents, type Followed, followArrival, isAway, pagedUnseen } from "./newestEdge";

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
  const at = (offset: number) => ({ nativeEvent: { contentOffset: { y: offset } } });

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

// A link to an old message, then a fling to the loaded edge while the
// newer page is out: the page's rows land beyond the edge with the list
// still said to be at it.
describe("a newer page landing at the edge", () => {
  const opened: Followed = { mount: "c/1", newest: "m8" };

  it("is neither followed nor read, the last page included", () => {
    const page = followArrival(opened, "c/1", "m58", false, true);
    expect(page.follow).toBe(false);
    expect(broughtIntoView(page.followed, "c/1", "m58")).toBe(false);
    // The last page: the range reaches the newest from the render after.
    const last = followArrival(page.followed, "c/1", "m90", false, true);
    expect(last.follow).toBe(false);
    expect(broughtIntoView(last.followed, "c/1", "m90")).toBe(false);
    // That render, the scroll event still to come: nothing yet.
    const after = followArrival(last.followed, "c/1", "m90", false, false);
    expect(after.follow).toBe(false);
    expect(broughtIntoView(after.followed, "c/1", "m90")).toBe(false);
  });

  it("is read once the reader has been away and come back to the edge", () => {
    const page = followArrival(opened, "c/1", "m90", false, true).followed;
    const away = followArrival(page, "c/1", "m90", true, false);
    expect(away.follow).toBe(false);
    expect(broughtIntoView(away.followed, "c/1", "m90")).toBe(false);
    const back = followArrival(away.followed, "c/1", "m90", false, false);
    expect(back.follow).toBe(true);
    expect(broughtIntoView(back.followed, "c/1", "m90")).toBe(true);
  });

  // Away while the page was still out does not count: the page's rows
  // were not there to scroll past.
  it("does not count being away before the range reached the newest", () => {
    const page = followArrival(opened, "c/1", "m58", true, true).followed;
    const next = followArrival(page, "c/1", "m90", false, true).followed;
    const after = followArrival(next, "c/1", "m90", false, false);
    expect(after.follow).toBe(false);
    expect(broughtIntoView(after.followed, "c/1", "m90")).toBe(false);
  });

  it("follows a message arriving after the pages, at the edge", () => {
    const page = followArrival(opened, "c/1", "m90", false, true).followed;
    const arrival = followArrival(page, "c/1", "m91", false, false);
    expect(arrival.follow).toBe(true);
    expect(broughtIntoView(arrival.followed, "c/1", "m91")).toBe(true);
  });

  it("leaves arrivals as they were when nothing was paged", () => {
    expect(followArrival(opened, "c/1", "m9", false, false).follow).toBe(true);
    expect(followArrival(opened, "c/1", "m9", true, false).follow).toBe(false);
  });

  // Android's platform follow stays off while a page's rows wait unseen
  // (Channel/index.tsx): the last page lands with the list at the edge
  // it had, the platform keeps the rows in view where they were, and
  // with its follow on it would then scroll over the page to the newest.
  it("says a page's rows wait unseen until they are followed", () => {
    expect(pagedUnseen(opened, "c/1", "m8")).toBe(false);
    const last = followArrival(opened, "c/1", "m90", false, true).followed;
    expect(pagedUnseen(last, "c/1", "m90")).toBe(true);
    // The render after, the range at the newest; then the scroll event
    // the platform's keeping of the rows in view raises: still unseen.
    const after = followArrival(last, "c/1", "m90", false, false).followed;
    expect(pagedUnseen(after, "c/1", "m90")).toBe(true);
    const kept = followArrival(after, "c/1", "m90", true, false).followed;
    expect(pagedUnseen(kept, "c/1", "m90")).toBe(true);
    // A message arriving while the reader is still short of the edge
    // waits with the page.
    const held = followArrival(kept, "c/1", "m91", true, false);
    expect(held.follow).toBe(false);
    expect(pagedUnseen(held.followed, "c/1", "m91")).toBe(true);
    // Back at the edge: followed, and the platform's follow returns.
    const back = followArrival(held.followed, "c/1", "m91", false, false);
    expect(back.follow).toBe(true);
    expect(pagedUnseen(back.followed, "c/1", "m91")).toBe(false);
  });

  // A page too short to take the list out of the band: the next message
  // is followed by the platform as any arrival is, so its follow is back
  // on in the render that brings it, before the app's own is issued.
  it("lets the platform follow a message arriving after the page", () => {
    const last = followArrival(opened, "c/1", "m90", false, true).followed;
    expect(pagedUnseen(last, "c/1", "m91")).toBe(false);
    const arrival = followArrival(last, "c/1", "m91", false, false);
    expect(arrival.follow).toBe(true);
    expect(pagedUnseen(arrival.followed, "c/1", "m91")).toBe(false);
  });

  it("says nothing of a list mounted since", () => {
    const last = followArrival(opened, "c/1", "m90", false, true).followed;
    expect(pagedUnseen(last, "c/2", "m90")).toBe(false);
  });
});
