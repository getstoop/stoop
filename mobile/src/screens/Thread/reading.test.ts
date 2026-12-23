import type { BlockedIds } from "@stoop/core/blocks";
import { LOG_CAP, threadItems } from "@stoop/core/channelLog";
import { CHANNEL, event, id, message, page } from "@stoop/core/channelLog/testing";
import { emptyScreen, type ScreenAction, screenReducer } from "@stoop/core/channelScreen";
import type { Message } from "@stoop/gen/stoop/chat/v1/message_pb";
import { describe, expect, it, vi } from "vitest";
import { newestToRead, readShown } from "../Channel/readPass";
import { createEdgeHold } from "../Channel/edgeHold";
import { reveals } from "../Channel/reveals";
import { newCount, nextSeen, type Seen } from "../Channel/unseen";

// When a thread is read, and what its jump control counts: the channel's
// functions (readPass, unseen) over a thread in the screen's state, with a
// pass after every change (which changes make one is useThreadRead's). Replies are numbered, the root before them all.

const ROOT = id(0);
const ME = "me";
const NOBODY: BlockedIds = new Set();

const reply = (index: number, seq = index + 1): Message =>
  message(id(index), { threadRootId: ROOT, inChannel: false, seq: BigInt(seq) });
const replies = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, at) => reply(from + at));

// The screen with the thread opened on replies from..to of `last`, the
// reader's marker at `marker` (null: never read).
function screen(from: number, to: number, { last = to, marker }: { last?: number; marker: number | null }) {
  let state = emptyScreen(CHANNEL);
  const rootAt = (seq: number) =>
    message(ROOT, {
      seq: BigInt(seq),
      thread: {
        replyCount: last,
        participating: true,
        unreadCount: last - (marker ?? 0),
        lastReadMessageId: marker === null ? "" : id(marker),
      },
    });
  // The channel's position: a reply takes the next, its summary the one after.
  let seq = last + 1;
  const memory = { marked: { current: "" } };
  // The server's newest reply, and how it answers a read.
  let newest = last;
  let refuse = false;
  const mark = vi.fn<(replyId: string) => Promise<void>>(async (replyId) => {
    if (refuse) throw new Error("offline");
    dispatch({ type: "threadRead", rootId: ROOT, lastReadMessageId: replyId || id(newest), whole: !replyId });
  });
  let seen: Seen = { mount: "", live: false, to: "" };
  let atEdge = to === last;
  let onScreen = true;
  // The hold at the edge, by a clock of the test's own.
  let clock = 0;
  const hold = createEdgeHold(
    () => {},
    () => clock,
  );

  const view = () => state.log.threads[ROOT];
  const readTo = () => state.log.rows.get(ROOT)?.thread?.lastReadMessageId ?? "";
  // A render, and its effect.
  const show = () => {
    const { hasNewer, newestId, generation } = view();
    seen = nextSeen(seen, { mount: `${ROOT}/${generation}`, live: !hasNewer, newestId: newestId ?? "", atEdge });
    const shown = threadItems(state.log, ROOT).slice(1);
    const newestSeen = newestToRead(shown, "", seen.to);
    void readShown(
      memory,
      { loaded: !!newestSeen, newestId: newestSeen, readTo: readTo(), live: !hasNewer, onScreen },
      () => mark(hasNewer ? "" : newestSeen),
    );
  };
  function dispatch(action: ScreenAction) {
    state = screenReducer(state, action);
    if (view()?.generation) show();
  }
  dispatch({ type: "threadOpening", rootId: ROOT });
  dispatch({
    type: "threadOpened",
    rootId: ROOT,
    epoch: 1,
    generation: 0,
    res: page(replies(from, to), { hasOlder: from > 1, hasNewer: to < last, channelSeq: last + 1 }),
    newAfter: marker === null ? "" : id(marker),
    lastAtOpening: id(last),
    root: rootAt(1),
  });
  const settled = () => new Promise((resolve) => setTimeout(resolve));

  return {
    mark,
    settled,
    // Where each read went up to, "" for the newest the server has.
    reads: () => mark.mock.calls.map(([replyId]) => replyId),
    readTo,
    unread: () => state.log.rows.get(ROOT)?.thread?.unreadCount,
    count: () =>
      newCount(state.log.rows, seen.to, readTo(), id(last), ME, NOBODY, (row) => row.threadRootId === ROOT),
    // Whether a reply rings nothing on this screen (notifications/quiet.ts).
    reveals: (index: number) =>
      reveals(id(index), {
        loaded: view().generation > 0,
        seenTo: seen.to,
        hasNewer: view().hasNewer,
        atEdge,
        holding: hold.holding(),
      }),
    // Several rows drawn at the edge push the list off it, held there.
    async pushedOff() {
      hold.arrived(true, atEdge);
      atEdge = false;
      show();
      await settled();
    },
    wait(ms: number) {
      clock += ms;
    },
    async scroll(toEdge: boolean) {
      atEdge = toEdge;
      show();
      await settled();
    },
    async cover(covered: boolean) {
      onScreen = !covered;
      show();
      await settled();
    },
    refuse(refusing: boolean) {
      refuse = refusing;
    },
    // A reply by someone else, and the summary that follows it.
    async arrive(index: number) {
      newest = index;
      dispatch({ type: "event", event: event({ case: "messageCreated", value: reply(index, ++seq) }) });
      dispatch({
        type: "event",
        event: event({
          case: "threadChanged",
          value: {
            channelId: CHANNEL,
            rootMessageId: ROOT,
            seq: BigInt(++seq),
            thread: { replyCount: index, recentAuthors: [{ id: "them" }] },
          },
        }),
      });
      await settled();
    },
    async pageNewer(first: number, final: number) {
      dispatch({
        type: "threadPagedNewer",
        rootId: ROOT,
        epoch: 1,
        generation: view().generation,
        res: page(replies(first, final), { hasNewer: final < newest }),
      });
      await settled();
    },
    async pageOlder(first: number, final: number) {
      dispatch({
        type: "threadPaged",
        rootId: ROOT,
        epoch: 1,
        generation: view().generation,
        res: page(replies(first, final), { hasOlder: first > 1 }),
      });
      await settled();
    },
    // A reconnect's newest page, merged without moving the range.
    async refreshed(first: number) {
      dispatch({ type: "refreshed", res: page(replies(first, newest)) });
      await settled();
    },
    hasNewer: () => view().hasNewer,
    async latest(first: number) {
      atEdge = true;
      dispatch({
        type: "threadOpened",
        rootId: ROOT,
        epoch: 1,
        generation: view().generation,
        res: page(replies(first, newest), { hasNewer: false }),
        newAfter: null,
      });
      await settled();
    },
    // The root as the server had it before the last read landed.
    async staleRoot() {
      dispatch({ type: "refreshed", res: page([rootAt(1)]) });
      await settled();
    },
  };
}

describe("a thread's reads", () => {
  it("reads it whole once the range passes the marker, beyond the range too", async () => {
    const thread = screen(20, 40, { last: 90, marker: 30 });
    await thread.settled();
    expect(thread.reads()).toEqual([""]);
    expect(thread.readTo()).toBe(id(90));
    expect(thread.unread()).toBe(0);
  });

  it("reads one opened at its newest page up to the newest reply shown", async () => {
    const thread = screen(1, 12, { marker: 9 });
    await thread.settled();
    expect(thread.reads()).toEqual([id(12)]);
    expect(thread.unread()).toBe(0);
  });

  it("reads nothing from a range at or before the marker, until a page passes it", async () => {
    const thread = screen(1, 10, { last: 60, marker: 20 });
    await thread.pageNewer(11, 20);
    expect(thread.reads()).toEqual([]);
    expect(thread.unread()).toBe(40);
    await thread.pageNewer(21, 30);
    expect(thread.reads()).toEqual([""]);
    expect(thread.readTo()).toBe(id(60));
  });

  it("reads one never read only once the range reaches its newest reply", async () => {
    const thread = screen(1, 10, { last: 30, marker: null });
    await thread.pageNewer(11, 20);
    expect(thread.reads()).toEqual([]);
    expect(thread.unread()).toBe(30);
    await thread.pageNewer(21, 30);
    expect(thread.reads()).toEqual([id(30)]);
    expect(thread.unread()).toBe(0);
  });

  it("reads a reply that arrives with the reader at the newest, once", async () => {
    const thread = screen(1, 5, { marker: 5 });
    await thread.arrive(6);
    expect(thread.reads()).toEqual([id(6)]);
    expect(thread.count()).toBe(0);
    expect(thread.unread()).toBe(0);
  });

  it("waits for the screen to be on top with the app open", async () => {
    const thread = screen(1, 5, { marker: 5 });
    await thread.cover(true);
    await thread.arrive(6);
    expect(thread.reads()).toEqual([]);
    await thread.cover(false);
    expect(thread.reads()).toEqual([id(6)]);
  });

  it("leaves what arrives out of view unread and counted, until the reader is back at the newest", async () => {
    const thread = screen(1, 5, { marker: 5 });
    await thread.scroll(false);
    await thread.arrive(6);
    await thread.arrive(7);
    expect(thread.reads()).toEqual([]);
    expect(thread.count()).toBe(2);
    expect(thread.unread()).toBe(2);
    await thread.scroll(true);
    expect(thread.reads()).toEqual([id(7)]);
    expect(thread.count()).toBe(0);
    expect(thread.unread()).toBe(0);
  });

  it("does the same for one never read, by the newest page the jump brings", async () => {
    const thread = screen(1, 10, { last: 30, marker: null });
    expect(thread.count()).toBe(0);
    await thread.arrive(31);
    expect(thread.count()).toBe(1);
    await thread.latest(25);
    expect(thread.reads()).toEqual([id(31)]);
    expect(thread.count()).toBe(0);
  });

  it("counts and reads nothing seen again as older pages past the cap take the newest end", async () => {
    const last = LOG_CAP + 30;
    const thread = screen(31, last, { marker: last });
    await thread.scroll(false);
    await thread.pageOlder(1, 30);
    expect(thread.hasNewer()).toBe(true);
    await thread.refreshed(last - 9);
    expect(thread.count()).toBe(0);
    await thread.arrive(last + 1);
    expect(thread.count()).toBe(1);
    expect(thread.unread()).toBe(1);
    expect(thread.reads()).toEqual([]);
    expect(thread.readTo()).toBe(id(last));
    await thread.latest(last - 9);
    expect(thread.reads()).toEqual([id(last + 1)]);
    expect(thread.count()).toBe(0);
  });

  it("asks again after a failure, on the next change", async () => {
    const thread = screen(1, 5, { marker: 5 });
    thread.refuse(true);
    await thread.arrive(6);
    expect(thread.unread()).toBe(1);
    thread.refuse(false);
    await thread.cover(true);
    await thread.cover(false);
    expect(thread.reads()).toEqual([id(6), id(6)]);
    expect(thread.unread()).toBe(0);
  });

  it("wins over the root as the server had it before the read", async () => {
    const thread = screen(1, 12, { marker: 9 });
    await thread.settled();
    await thread.staleRoot();
    expect(thread.reads()).toEqual([id(12), id(12)]);
    expect(thread.unread()).toBe(0);
  });
});

// What rings nothing in the thread on screen is what gets read there: a
// reply is asked about before its row comes, and again after it.
describe("what a thread on screen reveals", () => {
  it("is a reply that arrives with the reader at the newest, which is read", async () => {
    const thread = screen(1, 5, { marker: 5 });
    expect(thread.reveals(6)).toBe(true);
    await thread.arrive(6);
    expect(thread.reveals(6)).toBe(true);
    expect(thread.readTo()).toBe(id(6));
  });

  it("is not one that arrives with them scrolled up, left unread, until they are back", async () => {
    const thread = screen(1, 5, { marker: 5 });
    await thread.scroll(false);
    expect(thread.reveals(6)).toBe(false);
    await thread.arrive(6);
    expect(thread.reveals(6)).toBe(false);
    expect(thread.reveals(5)).toBe(true);
    expect(thread.unread()).toBe(1);
    await thread.scroll(true);
    expect(thread.reveals(6)).toBe(true);
    expect(thread.readTo()).toBe(id(6));
  });

  it("is not one beyond a range that stops short of the newest, even at the range's end", async () => {
    const thread = screen(1, 10, { last: 30, marker: 20 });
    await thread.scroll(true);
    expect(thread.reveals(31)).toBe(false);
    await thread.arrive(31);
    expect(thread.reveals(31)).toBe(false);
    expect(thread.reads()).toEqual([]);
    await thread.latest(25);
    expect(thread.reveals(31)).toBe(true);
    expect(thread.readTo()).toBe(id(31));
  });

  it("is one that arrives while the list is held at its edge, read once it is back there", async () => {
    const thread = screen(1, 5, { marker: 5 });
    await thread.arrive(6);
    await thread.pushedOff();
    expect(thread.reveals(7)).toBe(true);
    await thread.arrive(7);
    expect(thread.reveals(7)).toBe(true);
    await thread.scroll(true);
    expect(thread.readTo()).toBe(id(7));
  });

  it("is not one that arrives away from the edge once the hold is over", async () => {
    const thread = screen(1, 5, { marker: 5 });
    await thread.arrive(6);
    await thread.pushedOff();
    thread.wait(1000);
    expect(thread.reveals(7)).toBe(false);
    expect(thread.reveals(6)).toBe(true);
  });
});
