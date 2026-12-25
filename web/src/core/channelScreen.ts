import type {
  ListChangesResponse,
  ListMessagesResponse,
} from "../gen/stoop/chat/v1/chat_pb";
import type { Message } from "../gen/stoop/chat/v1/message_pb";
import type { Reaction } from "../gen/stoop/chat/v1/reaction_pb";
import type {
  ServerEvent,
  ThreadChanged,
} from "../gen/stoop/realtime/v1/realtime_pb";
import {
  type ChannelHeader,
  losesChannel,
  withHeaderEvent,
} from "./channelHeader";
import {
  type ChannelLog,
  caughtUp,
  channelItems,
  closedThread,
  emptyLog,
  FROM_ANSWER,
  FROM_PAGE,
  isShown,
  jumped,
  opened,
  paged,
  reconnected,
  refreshed,
  viewOf,
  withArrivals,
  withEvent,
  withOwnDelete,
  withOwnThreadDelete,
  withPatch,
  withThreadOverlay,
} from "./channelLog";
import { dmIsOneToOne } from "./dms";
import { firstNewMessageId } from "./grouping";
import { newBeforePage } from "./newBeforePage";
import { mutedOverlay, namesMe, viewerHalfAfter } from "./threadUnread";

// A channel screen's state over its log: the log itself (channelLog owns
// every rule about the rows), the header beside it (channelHeader), and
// the screen's own facts. Each answer and event is one action; the mobile
// app's useChannelLog makes the requests and dispatches them here.

// Why the channel can't be shown.
export type Outcome = "ended" | "gone" | "failed";

// Where the channel's list lands once it has rendered, after a range
// replaced or a jump to a row it holds: on a row, or at the newest end;
// or, as it opens on its newest page, on the "New" line. Cleared by the
// list through `landed` (web's ViewStatus.landOn), which knows one landing
// on a row from the next by the object.
export type Landing = { id: string } | { newLine: true } | "bottom";

// A thread a screen shows over the channel, by its root's id: held from
// the screen's opening it to its closing, so a page that lands for a
// thread since closed is nobody's. Gone is the thread's root (deleted,
// or never there); the channel's own loss is the screen's outcome.
export type ThreadScreen = {
  outcome: "gone" | "failed" | null;
  loadingOlder: boolean;
  // A page beyond the newest edge is out, as the channel's: only while
  // the thread's range stops short of its newest reply.
  loadingNewer: boolean;
  // As the channel's.
  olderFailedAt: number | null;
  newerFailedAt: number | null;
  // As the channel's: the reader's marker in the thread as it opened, or
  // its root when they had never read it; null for no "New" line
  // (threadUnread threadNewAfterId).
  newAfter: string | null;
  // The thread's newest reply as it opened, "" with none, whether or not
  // the page it opened on reaches it: what came after is new here to a
  // reader with no marker in the thread.
  lastAtOpening: string;
  // Which opening of the thread this is: a page asked for under an
  // earlier one (the thread closed and opened again since, its view's
  // generation counting afresh) is dropped.
  epoch: number;
};

export type ChannelScreen = {
  log: ChannelLog;
  // Set once the channel has opened; the screen is ready while it is.
  header: ChannelHeader | null;
  outcome: Outcome | null;
  // The session the channel opened with, for the requests after it.
  token: string;
  // The read marker as it was on opening, so the "New" line stays put as
  // the marker moves; null for no "New" line.
  newAfter: string | null;
  loadingOlder: boolean;
  // A page beyond the newest edge is out: only while the channel's range
  // stops short of the newest row (hasNewer).
  loadingNewer: boolean;
  // When the page last asked for at each edge failed, until a page is
  // next asked for there or the range is replaced: the screen offers a
  // retry for as long as it is set, and the engine holds off the list's
  // own asking for a while after it.
  olderFailedAt: number | null;
  newerFailedAt: number | null;
  landOn: Landing | null;
  threads: Record<string, ThreadScreen>;
  // The last thread opening's epoch.
  threadEpoch: number;
  // Threads a reply has named the reader in since its summary last moved
  // (core/threadUnread namesMe): its ThreadChanged counts them in.
  namedIn: Record<string, true>;
};

export type ScreenAction =
  // The first page with the header: opening, or opening again after a
  // failure or a reconnect that found the screen still loading. The
  // newest page, or the page around a message the screen opens at, which
  // then says where to land; without that the page picked for what is new
  // to the reader, and the first opening lands on its "New" line, if it
  // holds the first new message. Under the channel view's generation when
  // it was asked for: an answer from before a later open replaced the
  // range is dropped, header and all.
  | {
      type: "opened";
      header: ChannelHeader;
      res: ListMessagesResponse;
      token: string;
      generation: number;
      landOn?: Landing;
    }
  // The header fetched again after a reconnect.
  | { type: "header"; header: ChannelHeader }
  | { type: "failed"; outcome: Outcome }
  | { type: "retried" }
  | { type: "pagingOlder" }
  // Under the view's generation when the page was asked for; the log drops
  // one for a range since replaced.
  | { type: "paged"; res: ListMessagesResponse; generation: number }
  // A failure under a generation since replaced says nothing of the
  // range now shown, so it only ends the loading.
  | { type: "pageFailed"; generation: number; at: number }
  // The page beyond the newest edge of a range that stops short of the
  // newest row, the same way: it grows the range and, at the newest row,
  // the channel is live again.
  | { type: "pagingNewer" }
  | { type: "pagedNewer"; res: ListMessagesResponse; generation: number }
  | { type: "newerFailed"; generation: number; at: number }
  // A page that replaces the channel's range once open (channelLog
  // jumped): the page around a message jumped to, or the newest page
  // again from a range that stopped short of it. Under the view's
  // generation when it was asked for, as a page is; the list then lands
  // where it says.
  | {
      type: "jumped";
      res: ListMessagesResponse;
      generation: number;
      landOn: Landing;
    }
  // A landing with no page: on a row the range holds already, or at the
  // newest end of a range that reaches it.
  | { type: "land"; landOn: Landing }
  // The list has landed.
  | { type: "landed" }
  | { type: "event"; event: ServerEvent }
  | { type: "caughtUp"; res: ListChangesResponse }
  // A view's newest page asked for again after a reconnect's catch-up, or
  // a thread's root around itself: merged, the range and the position
  // left alone (channelLog refreshed), so the reader's half of a thread
  // summary changed elsewhere meanwhile is taken.
  | { type: "refreshed"; res: ListMessagesResponse }
  | { type: "reconnected" }
  // The answer to the reader's own send, or to their reaction toggle:
  // its row, merged by seq like an event's, as web's holdRow does while
  // the view is live (this screen's always is). The socket's event
  // usually lands first; either order leaves one row, since the server's
  // whole row wins a tie with the event's copy, or with a copy `reacted`
  // patched (FROM_ANSWER). A row, not a page: it answers to no
  // generation and no reconnect, so one that lands across a reconnect
  // or a fresh open is merged all the same, and the catch-up the
  // reconnect owes brings whatever was written around it.
  | { type: "sent"; message: Message }
  // The reader's own reaction, written to the held row at once and at
  // its own seq (channelLog withPatch), so the server's row replaces it:
  // the reactions_changed that follows at a higher seq, or the answer
  // dispatched as `sent`. Only while the row still stands at `seq`, the
  // one the toggle was made on: a refusal is reverted the same way, with
  // the reactions from before, and a row an event has replaced meanwhile
  // carries the server's list already and is left alone.
  | { type: "reacted"; messageId: string; seq: bigint; reactions: Reaction[] }
  // The reader's own delete, answered: the held row as a tombstone at
  // its own seq, gone from the list at once as the message_deleted that
  // follows makes it, with its pin rows (channelLog withOwnDelete). A
  // root with a thread summary is left to the server's update for it,
  // which fills the placeholder in.
  | { type: "deleted"; messageId: string }
  // A whole thread deleted by the reader (DeleteThread), answered: the
  // held root as a tombstone with no summary, at its own seq, so the
  // channel shows nothing of it at once, as the root's message_deleted
  // that follows makes it (channelLog withOwnThreadDelete).
  | { type: "threadDeleted"; rootId: string }
  // The reader's own pin or unpin, written to the held row at once and at
  // its own seq, as `reacted` is: the message_pinned that follows at a
  // higher seq replaces it, and a refusal is reverted the same way, only
  // while the row still stands at `seq`.
  | { type: "pinned"; messageId: string; seq: bigint; pinned: boolean }
  // A thread screen opening (again, after a failure): its replies' first
  // page is asked for.
  | { type: "threadOpening"; rootId: string }
  // The page of replies the thread opens on (the mobile app's
  // openingReplies), or its newest page in place of a range that stopped
  // short of it, under the thread view's generation when it was asked
  // for; an opening's with its root, merged as an answer's row, and the
  // thread's newest reply (ThreadScreen lastAtOpening).
  | {
      type: "threadOpened";
      rootId: string;
      epoch: number;
      res: ListMessagesResponse;
      generation: number;
      newAfter: string | null;
      lastAtOpening?: string;
      root?: Message;
      // The held root changed while this one was out.
      rootChanged?: boolean;
    }
  | { type: "threadFailed"; rootId: string; outcome: "gone" | "failed" }
  | { type: "threadPagingOlder"; rootId: string }
  | {
      type: "threadPaged";
      rootId: string;
      epoch: number;
      res: ListMessagesResponse;
      generation: number;
    }
  | {
      type: "threadPageFailed";
      rootId: string;
      epoch: number;
      generation: number;
      at: number;
    }
  // The page beyond the newest edge of a thread's range that stops short
  // of its newest reply, as the channel's.
  | { type: "threadPagingNewer"; rootId: string }
  | {
      type: "threadPagedNewer";
      rootId: string;
      epoch: number;
      res: ListMessagesResponse;
      generation: number;
    }
  | {
      type: "threadNewerFailed";
      rootId: string;
      epoch: number;
      generation: number;
      at: number;
    }
  // The thread screen has gone: the view goes with the rows only it kept.
  | { type: "threadClosed"; rootId: string }
  // The reader's own MarkThreadRead, answered with where it left their
  // marker; whole when it was asked for the newest reply, not up to one.
  | {
      type: "threadRead";
      rootId: string;
      lastReadMessageId: string;
      whole: boolean;
    }
  // The reader's own SetThreadMuted, answered (the ThreadMuted event
  // that follows says the same).
  | { type: "threadMuted"; rootId: string; muted: boolean };

export const emptyScreen = (channelId: string): ChannelScreen => ({
  log: emptyLog(channelId),
  header: null,
  outcome: null,
  token: "",
  newAfter: null,
  loadingOlder: false,
  loadingNewer: false,
  olderFailedAt: null,
  newerFailedAt: null,
  landOn: null,
  threads: {},
  threadEpoch: 0,
  namedIn: {},
});

export function screenReducer(
  state: ChannelScreen,
  action: ScreenAction,
): ChannelScreen {
  switch (action.type) {
    case "opened": {
      // Nothing a load still out brings back undoes the channel's loss,
      // and a stale open's answer is nobody's.
      if (state.outcome === "gone" || state.outcome === "ended") return state;
      if (action.generation !== state.log.channel.generation) return state;
      const log = opened(state.log, {
        generation: action.generation,
        res: action.res,
      });
      const newAfter = state.header
        ? state.newAfter
        : action.header.channel.lastReadMessageId;
      // By the rule that draws the line (core/grouping groupedRows). Not
      // on a newest page that leaves out something new: the line would
      // move up to that as older rows load. A page that stops short of the
      // newest was picked for the line (the mobile app's openingPage).
      const leavesOut =
        !action.res.hasNewer &&
        newBeforePage(action.res, action.header.channel);
      const atNew =
        !state.header &&
        !leavesOut &&
        firstNewMessageId(
          channelItems(log),
          newAfter,
          action.header.myUserId,
        ) !== undefined;
      return {
        ...state,
        log,
        header: action.header,
        outcome: null,
        token: action.token,
        newAfter,
        olderFailedAt: null,
        newerFailedAt: null,
        landOn:
          action.landOn ?? state.landOn ?? (atNew ? { newLine: true } : null),
      };
    }
    case "header":
      return state.header ? { ...state, header: action.header } : state;
    case "failed":
      // A load of what is on screen that can't reach the server keeps it.
      if (state.header && action.outcome === "failed") return state;
      return { ...state, outcome: action.outcome };
    case "retried":
      return state.outcome === "failed" ? { ...state, outcome: null } : state;
    case "pagingOlder":
      return { ...state, loadingOlder: true, olderFailedAt: null };
    case "paged":
      return {
        ...state,
        log: paged(state.log, "older", {
          generation: action.generation,
          res: action.res,
        }),
        loadingOlder: false,
        olderFailedAt: null,
      };
    case "pageFailed":
      return {
        ...state,
        loadingOlder: false,
        olderFailedAt:
          action.generation === state.log.channel.generation
            ? action.at
            : state.olderFailedAt,
      };
    case "pagingNewer":
      return { ...state, loadingNewer: true, newerFailedAt: null };
    case "pagedNewer":
      return {
        ...state,
        log: paged(state.log, "newer", {
          generation: action.generation,
          res: action.res,
        }),
        loadingNewer: false,
        newerFailedAt: null,
      };
    case "newerFailed":
      return {
        ...state,
        loadingNewer: false,
        newerFailedAt:
          action.generation === state.log.channel.generation
            ? action.at
            : state.newerFailedAt,
      };
    case "jumped":
      if (state.outcome === "gone" || state.outcome === "ended") return state;
      if (action.generation !== state.log.channel.generation) return state;
      return {
        ...state,
        log: jumped(state.log, {
          generation: action.generation,
          res: action.res,
        }),
        olderFailedAt: null,
        newerFailedAt: null,
        landOn: action.landOn,
      };
    case "land":
      if (state.outcome === "gone" || state.outcome === "ended") return state;
      return { ...state, landOn: action.landOn };
    case "landed":
      return state.landOn === null ? state : { ...state, landOn: null };
    case "event": {
      if (loses(state, action.event)) return { ...state, outcome: "gone" };
      const { header } = state;
      const payload = action.event.payload;
      // Read on another device, or by this one's MarkThreadRead.
      if (payload.case === "threadRead") {
        if (payload.value.channelId !== state.log.channelId) return state;
        const log = withThreadReadTo(
          state,
          payload.value.rootMessageId,
          payload.value.lastReadMessageId,
          false,
        );
        return log === state.log ? state : { ...state, log };
      }
      // Muted or unmuted on another device, or by this one's
      // SetThreadMuted.
      if (payload.case === "threadMuted") {
        if (payload.value.channelId !== state.log.channelId) return state;
        return withMuted(
          state,
          payload.value.rootMessageId,
          payload.value.muted,
        );
      }
      if (payload.case === "threadChanged")
        return withThreadChanged(state, action.event, payload.value);
      const log = withEvent(state.log, action.event);
      const next = header ? withHeaderEvent(header, action.event) : header;
      const named =
        payload.case === "messageCreated" &&
        payload.value.channelId === state.log.channelId &&
        namesMe(payload.value, header?.myUserId)
          ? { ...state.namedIn, [payload.value.threadRootId]: true as const }
          : state.namedIn;
      if (log === state.log && next === header && named === state.namedIn)
        return state;
      return { ...state, log, header: next, namedIn: named };
    }
    case "caughtUp":
      return { ...state, log: caughtUp(state.log, action.res) };
    case "reconnected":
      return { ...state, log: reconnected(state.log) };
    case "refreshed": {
      const log = refreshed(state.log, action.res);
      return log === state.log ? state : { ...state, log };
    }
    case "sent": {
      // Another channel's row is nobody's here, as with an event.
      if (action.message.channelId !== state.log.channelId) return state;
      const log = withArrivals(state.log, [action.message], FROM_ANSWER);
      return log === state.log ? state : { ...state, log };
    }
    case "reacted": {
      const log = withPatch(state.log, action.messageId, (held) =>
        held.seq === action.seq
          ? { ...held, reactions: action.reactions }
          : held,
      );
      return log === state.log ? state : { ...state, log };
    }
    case "deleted": {
      const log = withOwnDelete(state.log, action.messageId);
      return log === state.log ? state : { ...state, log };
    }
    case "threadDeleted": {
      const log = withOwnThreadDelete(state.log, action.rootId);
      return log === state.log ? state : { ...state, log };
    }
    case "pinned": {
      const log = withPatch(state.log, action.messageId, (held) =>
        held.seq === action.seq && held.pinned !== action.pinned
          ? { ...held, pinned: action.pinned }
          : held,
      );
      return log === state.log ? state : { ...state, log };
    }
    case "threadOpening": {
      const held = state.threads[action.rootId];
      if (held)
        return withThread(state, action.rootId, { ...held, outcome: null });
      const epoch = state.threadEpoch + 1;
      return withThread({ ...state, threadEpoch: epoch }, action.rootId, {
        outcome: null,
        loadingOlder: false,
        loadingNewer: false,
        olderFailedAt: null,
        newerFailedAt: null,
        newAfter: null,
        lastAtOpening: "",
        epoch,
      });
    }
    case "threadOpened": {
      const thread = state.threads[action.rootId];
      if (
        thread?.epoch !== action.epoch ||
        state.outcome === "gone" ||
        state.outcome === "ended"
      )
        return state;
      const held = action.root
        ? withOpeningRoot(state.log, action.root, !!action.rootChanged)
        : state.log;
      const log = opened(held, {
        rootId: action.rootId,
        generation: action.generation,
        res: action.res,
      });
      return withThread({ ...state, log }, action.rootId, {
        ...thread,
        outcome: null,
        olderFailedAt: null,
        newerFailedAt: null,
        newAfter: action.newAfter,
        lastAtOpening: action.lastAtOpening ?? thread.lastAtOpening,
      });
    }
    case "threadFailed": {
      const thread = state.threads[action.rootId];
      if (!thread) return state;
      // As the channel's: what is on screen stays when the server can't
      // be reached.
      const view = viewOf(state.log, action.rootId);
      if (action.outcome === "failed" && view && view.generation > 0)
        return state;
      return withThread(state, action.rootId, {
        ...thread,
        outcome: action.outcome,
      });
    }
    case "threadPagingOlder": {
      const thread = state.threads[action.rootId];
      return thread
        ? withThread(state, action.rootId, {
            ...thread,
            loadingOlder: true,
            olderFailedAt: null,
          })
        : state;
    }
    case "threadPaged": {
      const thread = state.threads[action.rootId];
      if (thread?.epoch !== action.epoch) return state;
      const log = paged(state.log, "older", {
        rootId: action.rootId,
        generation: action.generation,
        res: action.res,
      });
      return withThread({ ...state, log }, action.rootId, {
        ...thread,
        loadingOlder: false,
        olderFailedAt: null,
      });
    }
    case "threadPageFailed": {
      const thread = state.threads[action.rootId];
      if (!thread) return state;
      const same =
        thread.epoch === action.epoch &&
        viewOf(state.log, action.rootId)?.generation === action.generation;
      return withThread(state, action.rootId, {
        ...thread,
        loadingOlder: false,
        olderFailedAt: same ? action.at : thread.olderFailedAt,
      });
    }
    case "threadPagingNewer": {
      const thread = state.threads[action.rootId];
      return thread
        ? withThread(state, action.rootId, {
            ...thread,
            loadingNewer: true,
            newerFailedAt: null,
          })
        : state;
    }
    case "threadPagedNewer": {
      const thread = state.threads[action.rootId];
      if (thread?.epoch !== action.epoch) return state;
      const log = paged(state.log, "newer", {
        rootId: action.rootId,
        generation: action.generation,
        res: action.res,
      });
      return withThread({ ...state, log }, action.rootId, {
        ...thread,
        loadingNewer: false,
        newerFailedAt: null,
      });
    }
    case "threadNewerFailed": {
      const thread = state.threads[action.rootId];
      if (!thread) return state;
      const same =
        thread.epoch === action.epoch &&
        viewOf(state.log, action.rootId)?.generation === action.generation;
      return withThread(state, action.rootId, {
        ...thread,
        loadingNewer: false,
        newerFailedAt: same ? action.at : thread.newerFailedAt,
      });
    }
    case "threadClosed": {
      if (!(action.rootId in state.threads)) return state;
      const { [action.rootId]: _closed, ...threads } = state.threads;
      return {
        ...state,
        log: closedThread(state.log, action.rootId),
        threads,
      };
    }
    case "threadRead": {
      const log = withThreadReadTo(
        state,
        action.rootId,
        action.lastReadMessageId,
        action.whole,
      );
      return log === state.log ? state : { ...state, log };
    }
    case "threadMuted":
      return withMuted(state, action.rootId, action.muted);
  }
}

// The root an opening thread was answered with. The reader's half is the
// server's, unless the held root changed while it was out (a read, a
// mute), which it may be older than. Even then its marker is taken,
// forward only: a root held from an event may have none, which would say
// the thread was never read.
function withOpeningRoot(
  log: ChannelLog,
  root: Message,
  changed: boolean,
): ChannelLog {
  const source = changed ? FROM_ANSWER : FROM_PAGE;
  return withThreadOverlay(withArrivals(log, [root], source), root.id, {
    lastReadMessageId: root.thread?.lastReadMessageId ?? "",
  });
}

// How many replies by others are left after a marker, where the rows held
// say so: the thread's range reaches its newest reply and back to the
// marker, or the marker was moved to the newest reply (`whole`), since
// which each has come by an event. Undefined where some may not be held.
function repliesLeft(
  { log, header }: ChannelScreen,
  rootId: string,
  marker: string,
  whole: boolean,
): number | undefined {
  const view = viewOf(log, rootId);
  const holdsAll =
    !!view &&
    view.generation > 0 &&
    !view.hasNewer &&
    (!view.hasOlder || (view.oldestId !== null && marker >= view.oldestId));
  if (!holdsAll && !whole) return undefined;
  let left = 0;
  for (const row of log.rows.values()) {
    if (row.threadRootId !== rootId || row.id <= marker) continue;
    if (isShown(row) && row.author?.id !== header?.myUserId) left++;
  }
  return left;
}

// The reader's marker in a thread moved, here or on another device. A read
// goes up to a reply, which may be short of the newest, so the count is
// what is left after it; where the rows held can't say, it stays as it was
// for the server to settle (readLeavesUnsure).
function withThreadReadTo(
  state: ChannelScreen,
  rootId: string,
  lastReadMessageId: string,
  whole: boolean,
): ChannelLog {
  const held = state.log.rows.get(rootId)?.thread;
  const left = repliesLeft(state, rootId, lastReadMessageId, whole);
  if (!held || left === undefined)
    return withThreadOverlay(state.log, rootId, { lastReadMessageId });
  const unreadCount = Math.min(held.unreadCount, left);
  return withThreadOverlay(state.log, rootId, {
    lastReadMessageId,
    unreadCount,
    atYou: held.atYou && unreadCount > 0,
  });
}

// Whether a marker moved from `before` leaves a thread's line for the
// server to settle: replies counted that may be read, or, with some left,
// whether one of them is still at the reader (atYou, only ever the
// server's).
export function readLeavesUnsure(
  before: ChannelScreen,
  rootId: string,
  lastReadMessageId: string,
  whole: boolean,
): boolean {
  const held = before.log.rows.get(rootId)?.thread;
  if (!held?.unreadCount || lastReadMessageId <= held.lastReadMessageId)
    return false;
  const left = repliesLeft(before, rootId, lastReadMessageId, whole);
  return left === undefined || (left > 0 && held.atYou);
}

// The same after a summary with fewer replies than `before` held: the one
// gone may have been counted, or the one at the reader.
export function deleteLeavesUnsure(
  before: ChannelScreen,
  after: ChannelScreen,
  rootId: string,
): boolean {
  const was = before.log.rows.get(rootId)?.thread;
  const now = after.log.rows.get(rootId)?.thread;
  if (!was || !now?.unreadCount || now.replyCount >= was.replyCount)
    return false;
  return (
    now.atYou ||
    repliesLeft(after, rootId, now.lastReadMessageId, false) === undefined
  );
}

function withMuted(
  state: ChannelScreen,
  rootId: string,
  muted: boolean,
): ChannelScreen {
  const log = withThreadOverlay(state.log, rootId, mutedOverlay(muted));
  return log === state.log ? state : { ...state, log };
}

function withThread(
  state: ChannelScreen,
  rootId: string,
  thread: ThreadScreen,
): ChannelScreen {
  const held = state.threads[rootId];
  if (
    held &&
    held.outcome === thread.outcome &&
    held.loadingOlder === thread.loadingOlder &&
    held.loadingNewer === thread.loadingNewer &&
    held.olderFailedAt === thread.olderFailedAt &&
    held.newerFailedAt === thread.newerFailedAt &&
    held.newAfter === thread.newAfter &&
    held.lastAtOpening === thread.lastAtOpening &&
    held.epoch === thread.epoch
  )
    return state;
  return { ...state, threads: { ...state.threads, [rootId]: thread } };
}

// A new shared summary for a root: the log takes it at the event's seq,
// keeping the reader's half (channelLog withEvent), then that half moves
// on by web's rule (core/threadUnread). An event the log did not apply
// (stale, or the root not held) changes nothing, so a catch-up's copy of
// the root is never counted twice.
function withThreadChanged(
  state: ChannelScreen,
  event: ServerEvent,
  change: ThreadChanged,
): ChannelScreen {
  const { rootMessageId: rootId, thread: next } = change;
  const root = state.log.rows.get(rootId);
  let log = withEvent(state.log, event);
  const after = log.rows.get(rootId);
  if (root && after && after !== root && next) {
    const half = viewerHalfAfter(
      root,
      next,
      state.header?.myUserId,
      !!state.namedIn[rootId],
      dmIsOneToOne(state.header?.dm),
    );
    // The reply came first, and may have been read before its summary.
    if (newestReplyRead(log, rootId, half.lastReadMessageId))
      half.unreadCount = Math.min(
        half.unreadCount,
        root.thread?.unreadCount ?? 0,
      );
    // A reply gone may have been one of those counted.
    if (next.replyCount < (root.thread?.replyCount ?? 0))
      half.unreadCount = Math.min(
        half.unreadCount,
        repliesLeft({ ...state, log }, rootId, half.lastReadMessageId, false) ??
          half.unreadCount,
      );
    half.atYou &&= half.unreadCount > 0;
    log = withThreadOverlay(log, rootId, half);
  }
  const { [rootId]: _counted, ...namedIn } = state.namedIn;
  if (log === state.log && !(rootId in state.namedIn)) return state;
  return { ...state, log, namedIn };
}

// Whether the newest reply held in a thread is at or before the reader's
// marker in it. False with none held, which says nothing.
function newestReplyRead(log: ChannelLog, rootId: string, marker: string) {
  let newest = "";
  for (const row of log.rows.values())
    if (row.threadRootId === rootId && row.id > newest) newest = row.id;
  return newest !== "" && newest <= marker;
}

// Whether the event means the reader can no longer see the channel. With
// no header yet (the first page still out) only the channel's own
// deletion can say so.
function loses(state: ChannelScreen, event: ServerEvent): boolean {
  const { header } = state;
  if (header)
    return losesChannel(
      event,
      header.space?.id ?? "",
      header.channel.id,
      header.myUserId,
    );
  const payload = event.payload;
  return (
    payload.case === "channelDeleted" &&
    payload.value.channelId === state.log.channelId
  );
}
