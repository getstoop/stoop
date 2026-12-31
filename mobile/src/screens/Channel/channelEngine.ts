import type { Timestamp } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError } from "@connectrpc/connect";
import type { UploadedFile } from "@stoop/core/attachments";
import type { EventUpdate } from "@stoop/core/eventEdit";
import type { EventRequest } from "@stoop/core/eventForm";
import { changesMentionNames } from "@stoop/core/channelHeader";
import {
  forgetItems,
  hasPage,
  inRange,
  isShown,
  nextSince,
  showsInChannel,
  viewOf,
} from "@stoop/core/channelLog";
import {
  deleteLeavesUnsure,
  emptyScreen,
  type Outcome,
  readLeavesUnsure,
  type ScreenAction,
  screenReducer,
} from "@stoop/core/channelScreen";
import { toggledReactions } from "@stoop/core/reactions";
import { threadNewAfterId } from "@stoop/core/threadUnread";
import { ChannelKind } from "@stoop/gen/stoop/chat/v1/channel_pb";
import type { ListMessagesResponse } from "@stoop/gen/stoop/chat/v1/chat_pb";
import type { EventResponse, Message } from "@stoop/gen/stoop/chat/v1/message_pb";
import type { ServerEvent } from "@stoop/gen/stoop/realtime/v1/realtime_pb";
import { setChannelMuted } from "../../api/channels";
import * as events from "../../api/events";
import { cancelUpload, type LocalFile, type UploadOptions, uploadAttachment } from "../../api/files";
import {
  ChannelGone,
  deleteMessage,
  deleteThread,
  dismissLinkPreview,
  editMessage,
  loadChanges,
  loadChannel,
  loadHeader,
  loadAround,
  loadNewer,
  loadOlder,
  loadOpeningReplies,
  loadPage,
  loadReplies,
  loadRoot,
  markThreadRead,
  PAGE,
  type SendTo,
  sendMessage,
  setMessagePinned,
  setThreadMuted,
  toggleReaction,
} from "../../api/messages";
import * as polls from "../../api/polls";
import { sessionToken } from "../../api/servers";
import type { Subscribe } from "../../realtime/RealtimeProvider";
import type { SavedServer } from "../../servers";
import { sessionKey } from "../../servers/sessionKey";
import { changesConversationPeople } from "./conversationPeople";

// A channel's log while a screen shows it: the channel screen, and a
// thread screen pushed over it, share one, so a reply, an edit or a read
// lands once for both. Opened on the newest page, or on the page around
// a message the screen opens at (jumpTo), grown by a page as the reader
// scrolls up, and down again while the range stops short of the newest
// row (newer), replaced by the newest page on the way back (jumpToLatest),
// kept current by the realtime socket's events, and after a reconnect or
// a gap in the events caught up with ListChanges from the position it
// holds (never by fetching what is held again). A thread's view is
// opened on its newest replies while its screen holds it, and closed
// when that goes. The rules are the channel log's (core/channelLog) and
// the screen's state over it core/channelScreen's; this makes the
// requests and dispatches each answer. The log lives while any screen
// holds it and goes with the last (useChannelLog, useThread).

const RETRY_BASE_MS = 1000;
const RETRY_CAP_MS = 15_000;

// How long after a failed page the list's own asking at that edge gets no
// request. The list asks once per content length, and the spinner going
// and the retry row coming each change that, so without this every failure
// asks again at once. Once this has passed nothing asks until the list
// next moves or grows: the row stays drawn, so its length holds still. The
// reader's tap on the row needs no wait (retryOlder, retryNewer,
// retryOlderReplies).
const PAGE_COOLDOWN_MS = 10_000;

const cooledDown = (failedAt: number | null) => failedAt === null || Date.now() - failedAt >= PAGE_COOLDOWN_MS;

// Why a load failed, as the screen shows it.
function outcomeOf(err: unknown): Outcome {
  if (err instanceof ChannelGone) return "gone";
  if (err instanceof ConnectError && err.code === Code.Unauthenticated) return "ended";
  if (err instanceof ConnectError && (err.code === Code.NotFound || err.code === Code.PermissionDenied)) return "gone";
  return "failed";
}

// A refusal that won't change, so a catch-up stops asking.
const final = (err: unknown) => err instanceof ConnectError && err.code === Code.InvalidArgument;

// A refusal for something not found: a send's NotFound may be its root's
// or its quote's, not the channel's.
const notFound = (err: unknown) => err instanceof ConnectError && err.code === Code.NotFound;

// A refusal of what the reader asked to do. For a write that says nothing
// about the channel, which stays on screen.
const denied = (err: unknown) => err instanceof ConnectError && err.code === Code.PermissionDenied;

// A refusal that means the sign-in has ended. For a request about one
// message that is the only answer that says anything about the screen:
// NotFound is the message's, not the channel's, and PermissionDenied says
// what the reader may do to it.
const ended = (err: unknown) => err instanceof ConnectError && err.code === Code.Unauthenticated;

// What a failed page says beyond its own failure, when a retry can't help:
// the sign-in has ended, or what was being paged is gone (the cursors in a
// page's request aren't looked up, so NotFound is never about those, and
// a PermissionDenied is about reading what was paged: the channel, as
// catch-up, the header refresh and jump to latest take it, or the thread
// for a page of replies). Not outcomeOf, whose "failed" is
// the retry row's job here. A send leaves PermissionDenied to its caller
// because there it is about the write (denied). Going to "gone" used to
// lose the draft, so a denied page kept the retry row (STOOPMOBIL-18);
// the draft is now kept on the device and comes back if access returns.
const pageOutcome = (err: unknown): "ended" | "gone" | null =>
  ended(err) ? "ended" : notFound(err) || denied(err) ? "gone" : null;

// Where a jump landed: on the message (or on its root, naming the thread
// to open on it, for a reply that shows only there), or not: missing
// (the server has no row for it in the channel), failed (the ask didn't
// reach the server), or superseded (a later jump, or a range replaced
// under it, took its place: nothing to say).
export type JumpResult = {
  outcome: "found" | "missing" | "failed" | "superseded";
  threadRootId?: string;
};
const SUPERSEDED: JumpResult = { outcome: "superseded" };

// A jump asked for before the channel's header: the first page is asked
// for around it instead, and the answer is this jump's.
type PendingJump = { id: string; resolve: (result: JumpResult) => void };

// What the requests out for the log answer to: one lifetime from the
// first screen holding it to the last letting go. A request reads the
// lifetime it was made under when it lands and dispatches nothing once
// that has ended, and a catch-up running for it stops at its next step.
// A send's answer is the one exception: the row went into the channel
// whatever screen is showing, so it is merged all the same.
type Lifetime = {
  ended: boolean;
  // The open whose answer is wanted. An earlier one still out (a Ready
  // opened again while it was out) is dropped whichever lands first,
  // its failure too.
  opens: number;
  // The catch-up running, which a later ask waits on rather than
  // starting another.
  catchingUp: Promise<void> | null;
  // Ends a catch-up's wait before a retry early, when the socket is back.
  wake: (() => void) | null;
  // The header being loaded again for who a mention may name, and whether
  // an event asked again while it was out, or before the first header.
  renaming: boolean;
  renameAgain: boolean;
  // How many events have changed the header, so a load they overtook is
  // made again rather than put over them.
  headerChanges: number;
  // How many events have changed the reader's mute of the channel.
  muteChanges: number;
  // A jump asked for before the header: the open out, or the next one (a
  // Ready opening again, a retry), asks for the page around it.
  focus: PendingJump | null;
  // The newest page is out for a jump back to the latest message.
  jumpingLatest: boolean;
  // The threads whose line is being asked for, by root (askThreadLine).
  askingLines: Set<string>;
};

const newLifetime = (): Lifetime => ({
  ended: false,
  opens: 0,
  catchingUp: null,
  wake: null,
  renaming: false,
  renameAgain: false,
  headerChanges: 0,
  muteChanges: 0,
  focus: null,
  jumpingLatest: false,
  askingLines: new Set(),
});

export type ChannelEngine = ReturnType<typeof createEngine>;

// By server, session and channel: the log every screen showing that channel
// holds. By session too, so a sign-in as someone else is never handed the
// log, or the token, of the account before.
const engines = new Map<string, ChannelEngine>();

export const engineKey = (server: SavedServer, channelId: string) => `${sessionKey(server)}/${channelId}`;

// The channel's engine as a screen first renders: the one a screen holds
// already, or a new one that nothing knows of until it is held.
export function channelEngine(
  server: SavedServer,
  spaceId: string,
  channelId: string,
  subscribe: Subscribe,
): ChannelEngine {
  const key = engineKey(server, channelId);
  return engines.get(key) ?? createEngine(key, server, spaceId, channelId, subscribe);
}

// The engine a mounted screen holds: the one held for the channel already,
// or this one, which starts and becomes it. Let go with the function
// returned; the last to let go ends it. A thread's screen names its root,
// and the reply it is opened on, if any.
export function holdEngine(engine: ChannelEngine, rootId?: string, focusId?: string) {
  const held = engines.get(engine.key) ?? engine;
  const release = held.hold();
  const close = rootId === undefined ? undefined : held.holdThread(rootId, focusId);
  return {
    engine: held,
    release: () => {
      close?.();
      release();
    },
  };
}

function createEngine(key: string, server: SavedServer, spaceId: string, channelId: string, subscribe: Subscribe) {
  let state = emptyScreen(channelId);
  const watchers = new Set<() => void>();
  let holders = 0;
  let life = newLifetime();
  // Whether the channel is a voice room, known as the header lands.
  let voice = false;
  let unlisten: (() => void) | null = null;
  // By root: how many screens show the thread, and its latest open.
  const threadHolders = new Map<string, number>();
  const threadOpens = new Map<string, number>();
  // And the reply its first screen was opened on.
  const threadFocus = new Map<string, string>();

  // The state's latest value is readable as soon as an action is
  // dispatched, not only after React renders it.
  const dispatch = (action: ScreenAction) => {
    const next = screenReducer(state, action);
    if (next === state) return;
    state = next;
    for (const watcher of watchers) watcher();
  };

  // A voice room says so before its first page, and though that fails:
  // the channel's route needs no more to hand it to its screen
  // (ChannelOrRoom). The screen's state is left as it is.
  const heardKind = (kind: ChannelKind) => {
    if (voice || kind !== ChannelKind.VOICE) return;
    voice = true;
    for (const watcher of watchers) watcher();
  };

  const token = async () => state.token || (await sessionToken(server.id).catch(() => null)) || "";

  // The reader's own poll (api/polls createPoll, createTimePoll): sent,
  // then its answer merged like a send's. Nothing is shown before the
  // server answers; a refusal is thrown for the form to show, one that
  // means the sign-in has ended shows as such too.
  async function posted(create: () => Promise<Message>) {
    const mine = life;
    let message: Message;
    try {
      message = await create();
    } catch (err) {
      if (!mine.ended && ended(err)) dispatch({ type: "failed", outcome: "ended" });
      throw err;
    }
    if (!mine.ended) dispatch({ type: "sent", message });
  }

  const rest = (mine: Lifetime, ms: number) =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(done, ms);
      function done() {
        clearTimeout(timer);
        mine.wake = null;
        resolve();
      }
      mine.wake = done;
    });

  // ListChanges from the log's position, page after page while the server
  // has more, until the log owes nothing: one run at a time. A failure
  // leaves the catch-up owed and asks again after a growing wait, which
  // the socket's Ready cuts short. It goes on in the background, where a
  // call keeps its server's socket open (RealtimeProvider) and coming back
  // brings no Ready to start another. A refusal that means the channel is
  // gone or the sign-in has ended shows as such.
  function catchUp(): Promise<void> {
    const mine = life;
    if (!mine.catchingUp) {
      mine.catchingUp = runCatchUp(mine).finally(() => {
        mine.catchingUp = null;
      });
    }
    return mine.catchingUp;
  }

  async function runCatchUp(mine: Lifetime) {
    let delay = RETRY_BASE_MS;
    for (;;) {
      // Before the channel's own page a thread's may have positioned
      // the log, so the session is looked up when the header has none.
      const session = await token();
      const { log } = state;
      if (mine.ended || !session || !log.needsCatchUp || !hasPage(log)) return;
      try {
        let since = log.seq;
        for (;;) {
          const res = await loadChanges(server.origin, session, channelId, since);
          if (mine.ended) return;
          dispatch({ type: "caughtUp", res });
          if (!res.hasMore || res.messages.length === 0) break;
          since = nextSince(since, res);
        }
        delay = RETRY_BASE_MS;
      } catch (err) {
        if (mine.ended || final(err)) return;
        const outcome = outcomeOf(err);
        if (outcome !== "failed") {
          dispatch({ type: "failed", outcome });
          return;
        }
        await rest(mine, delay);
        delay = Math.min(delay * 2, RETRY_CAP_MS);
      }
    }
  }

  // The header and the first page: the newest, or the one with the first
  // message new to the reader (api/openingPage), or the page around a jump
  // asked for before the header (the screen opened at a message), which
  // then lands on it, or on its root for a reply that shows only in its
  // thread; a message not in the channel lands the newest page at its
  // bottom. The latest open is the one whose answer is wanted: a Ready
  // while this one is out opens again, since this one may have read the
  // server before the socket was back, and then this answer is dropped
  // whether it lands before or after. The log is held from the start, so
  // events about the channel have somewhere to go meanwhile; the page's
  // position says whether one of them is still owed.
  async function open() {
    const mine = life;
    const attempt = ++mine.opens;
    const stale = () => mine.ended || mine.opens !== attempt;
    const token = await sessionToken(server.id).catch(() => null);
    if (stale()) return;
    if (!token) {
      dispatch({ type: "failed", outcome: "ended" });
      return;
    }
    const generation = state.log.channel.generation;
    const focus = mine.focus;
    try {
      const { header, page, found } = await loadChannel(server.origin, token, spaceId, channelId, focus?.id, (loaded) => {
        if (!mine.ended) heardKind(loaded.channel.kind);
      });
      if (stale()) return;
      const threadRootId = page.threadRootId || undefined;
      const landOn = focus ? (found ? { id: threadRootId ?? focus.id } : "bottom") : undefined;
      dispatch({ type: "opened", header, res: page, token, generation, landOn });
      if (state.log.needsCatchUp) void catchUp();
      if (mine.renameAgain) void reloadNames();
      // The jump this page was asked for; one asked for while it was out
      // is made now, the header being there.
      const pending = mine.focus;
      mine.focus = null;
      if (pending && pending === focus) pending.resolve({ outcome: found ? "found" : "missing", threadRootId });
      else if (pending) void jumpOnce(pending.id).then(pending.resolve);
    } catch (err) {
      if (!stale()) dispatch({ type: "failed", outcome: outcomeOf(err) });
    }
  }

  // The channel landed on a message, the header being there: on the row
  // where the range holds and shows it, with no request; otherwise the
  // page around it replaces the range (core/channelScreen `jumped`),
  // unless a later jump replaced it first. A message the server has no
  // row for in the channel is missing; a failure to ask is failed, and
  // one that means the sign-in has ended shows as such.
  async function jumpOnce(messageId: string): Promise<JumpResult> {
    const mine = life;
    const { log } = state;
    const row = log.rows.get(messageId);
    if (row && isShown(row) && showsInChannel(row) && inRange(log.channel, messageId)) {
      dispatch({ type: "land", landOn: { id: messageId } });
      return { outcome: "found" };
    }
    const generation = log.channel.generation;
    let res: ListMessagesResponse;
    try {
      res = await loadAround(server.origin, await token(), channelId, messageId, PAGE);
    } catch (err) {
      if (mine.ended) return SUPERSEDED;
      if (ended(err)) dispatch({ type: "failed", outcome: "ended" });
      return { outcome: notFound(err) ? "missing" : "failed" };
    }
    if (mine.ended || state.log.channel.generation !== generation) return SUPERSEDED;
    const threadRootId = res.threadRootId || undefined;
    dispatch({ type: "jumped", res, generation, landOn: { id: threadRootId ?? messageId } });
    return { outcome: "found", threadRootId };
  }

  // After a reconnect the header's facts may have changed too (a rename,
  // a member count), and the channel may be gone. An event changing the
  // header while this was out may be newer than what it read, so then it
  // is asked for again.
  async function refreshHeader(): Promise<void> {
    const mine = life;
    const changes = mine.headerChanges;
    try {
      const header = await loadHeader(server.origin, state.token, spaceId, channelId);
      if (mine.ended) return;
      if (mine.headerChanges !== changes) return refreshHeader();
      dispatch({ type: "header", header });
    } catch (err) {
      const outcome = outcomeOf(err);
      if (!mine.ended && outcome !== "failed") dispatch({ type: "failed", outcome });
    }
  }

  // The header again for a change to who a mention may name: a burst of
  // events asks once more after the load out, never once each.
  async function reloadNames() {
    const mine = life;
    if (mine.renaming) {
      mine.renameAgain = true;
      return;
    }
    mine.renaming = true;
    do {
      mine.renameAgain = false;
      await refreshHeader();
    } while (mine.renameAgain && !mine.ended);
    mine.renaming = false;
  }

  // A send naming a root or a quote refused as not found: whether the
  // channel went is the header's to say, and with the channel still there,
  // a root the server no longer has (a retention sweep, say) is the
  // thread gone, not the channel. A failure to ask leaves both alone.
  async function confirmGone(mine: Lifetime, rootId: string) {
    await refreshHeader();
    if (mine.ended || state.outcome || !rootId || !threadHolders.has(rootId)) return;
    let gone: boolean;
    try {
      gone = !(await loadRoot(server.origin, await token(), channelId, rootId));
    } catch (err) {
      gone = notFound(err);
    }
    if (gone && !mine.ended && threadHolders.has(rootId)) dispatch({ type: "threadFailed", rootId, outcome: "gone" });
  }

  // The page around the reply a thread is opened on, or null where the
  // server has no such reply: the thread then opens as it would with none
  // named.
  async function repliesAroundFocus(session: string, rootId: string, focus: string) {
    try {
      return await loadReplies(server.origin, session, channelId, rootId, { aroundId: focus });
    } catch (err) {
      if (notFound(err)) return null;
      throw err;
    }
  }

  // A thread's newest replies, or the page with the first one new to the
  // reader when that is further back (api/openingPage openingReplies).
  // One opened on a reply opens on the page that holds it instead: the
  // newest if it is there, or else the page around it. Its
  // root is asked for each time: the log may not hold it, or may hold it
  // from an event or an answer, which leaves the reader's half of its
  // summary empty, and an empty marker is only "never read" from the
  // server's list. Where the "New" line goes (core/threadUnread
  // threadNewAfterId) is dispatched as it was when the page was chosen,
  // since the read that follows moves the marker. The
  // latest open per thread is the one whose answer is wanted, and none
  // once its screen has let go. A root the server has no row for is the
  // thread gone.
  async function openThread(rootId: string) {
    const mine = life;
    const attempt = (threadOpens.get(rootId) ?? 0) + 1;
    threadOpens.set(rootId, attempt);
    const stale = () => mine.ended || threadOpens.get(rootId) !== attempt || !threadHolders.has(rootId);
    dispatch({ type: "threadOpening", rootId });
    const epoch = state.threads[rootId]?.epoch ?? 0;
    const session = await token();
    if (stale()) return;
    if (!session) {
      dispatch({ type: "failed", outcome: "ended" });
      return;
    }
    const generation = viewOf(state.log, rootId)?.generation ?? 0;
    const held = state.log.rows.get(rootId);
    try {
      const [newest, root] = await Promise.all([
        loadReplies(server.origin, session, channelId, rootId),
        loadRoot(server.origin, session, channelId, rootId),
      ]);
      if (stale()) return;
      if (!root && !state.log.rows.has(rootId)) {
        dispatch({ type: "threadFailed", rootId, outcome: "gone" });
        return;
      }
      const summary = root?.thread;
      const newAfter = root ? threadNewAfterId(root) : null;
      const focus = threadFocus.get(rootId);
      const onFocus = newest.messages.some((reply) => reply.id === focus);
      const around = focus && focus !== rootId && !onFocus ? await repliesAroundFocus(session, rootId, focus) : null;
      if (stale()) return;
      const res = around
        ? around
        : summary && newAfter !== null && !onFocus
          ? await loadOpeningReplies(
              server.origin,
              session,
              channelId,
              rootId,
              newest,
              summary,
              state.header?.myUserId,
            )
          : newest;
      if (stale()) return;
      const lastAtOpening = newest.messages.at(-1)?.id ?? "";
      const rootChanged = state.log.rows.get(rootId) !== held;
      dispatch({ type: "threadOpened", rootId, epoch, res, generation, newAfter, lastAtOpening, root, rootChanged });
      if (state.log.needsCatchUp) void catchUp();
    } catch (err) {
      if (stale()) return;
      const outcome = outcomeOf(err);
      if (outcome === "ended") dispatch({ type: "failed", outcome });
      else dispatch({ type: "threadFailed", rootId, outcome });
    }
  }

  // A thread's line as the server has it, after a read or a deleted reply
  // whose rows are not all held (core/channelScreen readLeavesUnsure,
  // deleteLeavesUnsure): its root around itself,
  // one request per root at a time. An answer the held root has changed
  // under (a reply, a later read, a mute) may be older than that, so it is
  // asked for again. A failure leaves the line as held, for the next read,
  // page or reconnect.
  async function askThreadLine(rootId: string) {
    const mine = life;
    if (mine.askingLines.has(rootId)) return;
    mine.askingLines.add(rootId);
    try {
      for (;;) {
        const held = state.log.rows.get(rootId);
        const res = await loadAround(server.origin, await token(), channelId, rootId);
        if (mine.ended) return;
        if (state.log.rows.get(rootId) !== held) continue;
        dispatch({ type: "refreshed", res });
        return;
      }
    } catch {
      // Left as held.
    } finally {
      mine.askingLines.delete(rootId);
    }
  }

  function onEvent(event: ServerEvent) {
    if (event.payload.case === "credentialRevoked") {
      dispatch({ type: "failed", outcome: "ended" });
      return;
    }
    if (event.payload.case !== "ready") {
      const before = state.header;
      const held = state;
      const read = event.payload.case === "threadRead" ? event.payload.value : null;
      const changed = event.payload.case === "threadChanged" ? event.payload.value : null;
      const unsure =
        read?.channelId === channelId && readLeavesUnsure(state, read.rootMessageId, read.lastReadMessageId, false);
      dispatch({ type: "event", event });
      if (read && unsure) void askThreadLine(read.rootMessageId);
      if (changed && deleteLeavesUnsure(held, state, changed.rootMessageId)) void askThreadLine(changed.rootMessageId);
      if (before && state.header !== before) life.headerChanges++;
      if (before && state.header && state.header.channel.muted !== before.channel.muted) life.muteChanges++;
      if (state.log.needsCatchUp) void catchUp();
      // A new role for the reader says nothing about what it permits; the
      // header fetched again carries the space's my_permissions. Voice
      // turned on or off changes which rooms the server lists, which an
      // event's card names its room from (`rooms`).
      const { header } = state;
      const voiceTurned =
        event.payload.case === "spaceUpdated" &&
        !!before?.space &&
        !!header?.space &&
        before.space.voiceEnabled !== header.space.voiceEnabled;
      if (
        voiceTurned ||
        (event.payload.case === "memberRoleChanged" &&
          header &&
          !!header.space &&
          event.payload.value.spaceId === header.space.id &&
          event.payload.value.userId === header.myUserId)
      )
        void refreshHeader();
      else if (
        !state.outcome &&
        (changesMentionNames(event, spaceId, channelId, header?.channel.private ?? true) ||
          changesConversationPeople(event, spaceId, header))
      ) {
        // Before the first header, the open out may have read the server
        // before this; it asks again once it lands.
        if (header) void reloadNames();
        else life.renameAgain = true;
      }
      return;
    }
    // The socket is back. A channel or a thread not yet open is opened
    // again, since a load still out may have read the server before the
    // socket was. Once any page has positioned the log it owes a catch-up
    // from where it stands (a catch-up waiting to retry goes now), and
    // after it each view's newest page is asked for again, for what
    // changed elsewhere with no seq: a thread read or muted.
    const { header, outcome } = state;
    if (outcome === "ended" || outcome === "gone") return;
    for (const rootId of threadHolders.keys()) {
      const gone = state.threads[rootId]?.outcome === "gone";
      if (!gone && !viewOf(state.log, rootId)?.generation) void openThread(rootId);
    }
    if (hasPage(state.log)) {
      const mine = life;
      dispatch({ type: "reconnected" });
      mine.wake?.();
      void catchUp().then(() => refreshViews(mine));
    }
    if (!header) {
      void open();
      return;
    }
    void refreshHeader();
  }

  // The newest page of each view that has one, and each open thread's
  // root, merged with the range and the position left alone (as web's
  // refreshViews). A failure is left to the next reconnect.
  async function refreshViews(mine: Lifetime) {
    const session = await token();
    if (mine.ended || !session) return;
    const pages: Promise<ListMessagesResponse>[] = [];
    if (state.log.channel.generation > 0) pages.push(loadPage(server.origin, session, channelId));
    for (const [rootId, view] of Object.entries(state.log.threads)) {
      if (view.generation === 0) continue;
      pages.push(
        loadReplies(server.origin, session, channelId, rootId),
        loadAround(server.origin, session, channelId, rootId),
      );
    }
    await Promise.all(
      pages.map((page) =>
        page.then(
          (res) => {
            if (!mine.ended) dispatch({ type: "refreshed", res });
          },
          () => {},
        ),
      ),
    );
  }

  function start() {
    if (!engines.has(key)) engines.set(key, self);
    state = emptyScreen(channelId);
    for (const watcher of watchers) watcher();
    life = newLifetime();
    unlisten = subscribe(server.id, onEvent);
    void open();
  }

  function stop() {
    life.ended = true;
    life.wake?.();
    life.focus?.resolve(SUPERSEDED);
    life.focus = null;
    unlisten?.();
    unlisten = null;
    threadHolders.clear();
    threadFocus.clear();
    forgetItems(channelId);
    if (engines.get(key) === self) engines.delete(key);
  }

  const self = {
    key,
    current: () => state,
    // Whether the channel is known to be a voice room (heardKind).
    isVoice: () => voice,
    subscribe(watcher: () => void) {
      watchers.add(watcher);
      return () => {
        watchers.delete(watcher);
      };
    },

    // A screen showing the channel, until the function returned is
    // called. The first starts the log; the last ends it.
    hold() {
      holders++;
      if (holders === 1) start();
      let held = true;
      return () => {
        if (!held) return;
        held = false;
        holders--;
        if (holders === 0) stop();
      };
    },

    // A screen showing a thread, held the same way, inside a hold of the
    // channel: the first opens its view, the last closes it.
    holdThread(rootId: string, focusId?: string) {
      const count = (threadHolders.get(rootId) ?? 0) + 1;
      threadHolders.set(rootId, count);
      if (count === 1) {
        if (focusId) threadFocus.set(rootId, focusId);
        void openThread(rootId);
      }
      let held = true;
      return () => {
        if (!held) return;
        held = false;
        const left = (threadHolders.get(rootId) ?? 1) - 1;
        if (left > 0) {
          threadHolders.set(rootId, left);
          return;
        }
        threadHolders.delete(rootId);
        threadFocus.delete(rootId);
        dispatch({ type: "threadClosed", rootId });
        forgetItems(channelId, rootId);
      };
    },

    // The list reached its oldest edge: the page above it, unless the last
    // one failed too recently.
    async older(): Promise<void> {
      if (cooledDown(state.olderFailedAt)) await self.retryOlder();
    },

    // The page above the oldest message held, once at a time. Past the
    // view's cap the newest end goes and the range stops short of the
    // newest row; the pill brings the reader back (jumpToLatest).
    async retryOlder() {
      const mine = life;
      const { log, token, loadingOlder } = state;
      const view = log.channel;
      if (loadingOlder || !token || !view.hasOlder || !view.oldestId) return;
      dispatch({ type: "pagingOlder" });
      try {
        const res = await loadOlder(server.origin, token, channelId, view.oldestId);
        if (!mine.ended) dispatch({ type: "paged", res, generation: view.generation });
      } catch (err) {
        if (mine.ended) return;
        dispatch({ type: "pageFailed", generation: view.generation, at: Date.now() });
        const outcome = pageOutcome(err);
        if (outcome) dispatch({ type: "failed", outcome });
      }
    },

    // The list reached its newest edge, the same way.
    async newer(): Promise<void> {
      if (cooledDown(state.newerFailedAt)) await self.retryNewer();
    },

    // The page below the newest message held, while the range stops short
    // of the newest row, the same way; past the cap the oldest end goes.
    // Not while a landing is owed: the list reports its newest edge
    // reached as a replaced range lays out, before the landing scroll.
    async retryNewer() {
      const mine = life;
      const { log, token, loadingNewer, landOn } = state;
      const view = log.channel;
      if (loadingNewer || landOn !== null || !token || !view.hasNewer || !view.newestId) return;
      dispatch({ type: "pagingNewer" });
      try {
        const res = await loadNewer(server.origin, token, channelId, view.newestId);
        if (!mine.ended) dispatch({ type: "pagedNewer", res, generation: view.generation });
      } catch (err) {
        if (mine.ended) return;
        dispatch({ type: "newerFailed", generation: view.generation, at: Date.now() });
        const outcome = pageOutcome(err);
        if (outcome) dispatch({ type: "failed", outcome });
      }
    },

    // The channel landed on a message (jumpOnce): on the row it holds, or
    // on the page around it. Before the header the open out asks for that
    // page instead, and this answers with it; once the log has gone, or
    // when a later jump takes its place, as superseded. Lands on the root
    // of a reply that shows only in its thread, and names the thread for
    // the caller to open on the reply.
    jumpTo(messageId: string): Promise<JumpResult> {
      const mine = life;
      if (mine.ended) return Promise.resolve(SUPERSEDED);
      if (state.header) return jumpOnce(messageId);
      return new Promise((resolve) => {
        mine.focus?.resolve(SUPERSEDED);
        mine.focus = { id: messageId, resolve };
      });
    },

    // Back to the newest message from a range that stops short of it: the
    // newest page replaces the range (`jumped`), and the list lands at
    // its bottom; one at a time, and nothing while the range reaches the
    // newest row already (the list scrolls there itself). A refusal that
    // means the channel is gone or the sign-in has ended shows as such;
    // any other leaves the range as it was.
    async jumpToLatest() {
      const mine = life;
      const { log, token } = state;
      const view = log.channel;
      if (mine.jumpingLatest || !token || !view.hasNewer || !view.newestId) return;
      mine.jumpingLatest = true;
      try {
        const res = await loadPage(server.origin, token, channelId);
        if (mine.ended || state.log.channel.generation !== view.generation) return;
        dispatch({ type: "jumped", res, generation: view.generation, landOn: "bottom" });
      } catch (err) {
        const outcome = outcomeOf(err);
        if (!mine.ended && outcome !== "failed") dispatch({ type: "failed", outcome });
      } finally {
        mine.jumpingLatest = false;
      }
    },

    // The list has landed where the state said.
    landed() {
      dispatch({ type: "landed" });
    },

    // The thread's list reached its oldest edge, the same way.
    async olderReplies(rootId: string): Promise<void> {
      if (cooledDown(state.threads[rootId]?.olderFailedAt ?? null)) await self.retryOlderReplies(rootId);
    },

    // The thread's replies above the oldest held, the same way, past the
    // cap too (latestReplies brings the reader back).
    async retryOlderReplies(rootId: string) {
      const mine = life;
      const { log, threads } = state;
      const view = log.threads[rootId];
      const thread = threads[rootId];
      if (!thread || thread.loadingOlder || !view?.hasOlder || !view.oldestId) return;
      dispatch({ type: "threadPagingOlder", rootId });
      try {
        const res = await loadReplies(server.origin, await token(), channelId, rootId, { beforeId: view.oldestId });
        if (!mine.ended) {
          dispatch({ type: "threadPaged", rootId, epoch: thread.epoch, res, generation: view.generation });
        }
      } catch (err) {
        if (mine.ended) return;
        dispatch({ type: "threadPageFailed", rootId, epoch: thread.epoch, generation: view.generation, at: Date.now() });
        // As openThread: a NotFound here may be the root's, and a
        // PermissionDenied is about reading the replies, so it is the
        // thread that is gone, not the channel.
        const outcome = pageOutcome(err);
        if (outcome === "ended") dispatch({ type: "failed", outcome });
        else if (outcome) dispatch({ type: "threadFailed", rootId, outcome });
      }
    },

    // The thread's list reached its newest edge, the same way.
    async newerReplies(rootId: string): Promise<void> {
      if (cooledDown(state.threads[rootId]?.newerFailedAt ?? null)) await self.retryNewerReplies(rootId);
    },

    // The thread's replies below the newest held, while its range stops
    // short of the newest reply, the same way. The thread's screen holds
    // its list's asking back while it lands.
    async retryNewerReplies(rootId: string) {
      const mine = life;
      const { log, threads } = state;
      const view = log.threads[rootId];
      const thread = threads[rootId];
      if (!thread || thread.loadingNewer || !view?.hasNewer || !view.newestId) return;
      dispatch({ type: "threadPagingNewer", rootId });
      const asked = { rootId, epoch: thread.epoch, generation: view.generation };
      try {
        const res = await loadReplies(server.origin, await token(), channelId, rootId, { afterId: view.newestId });
        if (!mine.ended) dispatch({ type: "threadPagedNewer", ...asked, res });
      } catch (err) {
        if (mine.ended) return;
        dispatch({ type: "threadNewerFailed", ...asked, at: Date.now() });
        const outcome = pageOutcome(err);
        if (outcome === "ended") dispatch({ type: "failed", outcome });
        else if (outcome) dispatch({ type: "threadFailed", rootId, outcome });
      }
    },

    // The thread's page around a reply its range does not hold, in the
    // range's place, for its screen to land on, as jumpOnce's for the
    // channel. A reply the server has no row for in the thread is missing.
    // Whether the answer is still wanted (the reader hasn't gone
    // elsewhere, nor the reply come meanwhile) is asked as it lands: if
    // so it goes in whatever range is there by then, if not nowhere.
    async repliesAround(rootId: string, replyId: string, wanted: () => boolean): Promise<JumpResult["outcome"]> {
      const mine = life;
      const epoch = state.threads[rootId]?.epoch;
      let res: ListMessagesResponse;
      try {
        res = await loadReplies(server.origin, await token(), channelId, rootId, { aroundId: replyId });
      } catch (err) {
        if (mine.ended) return "superseded";
        if (ended(err)) dispatch({ type: "failed", outcome: "ended" });
        return notFound(err) ? "missing" : "failed";
      }
      const thread = state.threads[rootId];
      const view = state.log.threads[rootId];
      if (mine.ended || !wanted() || !view || thread?.epoch !== epoch) return "superseded";
      const { generation } = view;
      dispatch({ type: "threadOpened", rootId, epoch, res, generation, newAfter: thread.newAfter });
      return "found";
    },

    // The thread's newest page in place of a range that stops short of
    // it, as jumpToLatest: the jump button's, and for the reader's own reply
    // to be seen. The list is then another one, which starts at its bottom.
    async latestReplies(rootId: string) {
      const mine = life;
      const view = state.log.threads[rootId];
      const thread = state.threads[rootId];
      if (!thread || !view?.hasNewer) return;
      const { epoch, newAfter } = thread;
      const { generation } = view;
      try {
        const res = await loadReplies(server.origin, await token(), channelId, rootId);
        if (!mine.ended) dispatch({ type: "threadOpened", rootId, epoch, res, generation, newAfter });
      } catch (err) {
        if (mine.ended) return;
        const outcome = pageOutcome(err);
        if (outcome === "ended") dispatch({ type: "failed", outcome });
        else if (outcome) dispatch({ type: "threadFailed", rootId, outcome });
      }
    },

    retry() {
      dispatch({ type: "retried" });
      void open();
    },

    retryThread(rootId: string) {
      if (threadHolders.has(rootId)) void openThread(rootId);
    },

    // The reader's marker in the thread moved up to a reply, or to its
    // newest with none named, and its count brought in line here at once
    // (the ThreadRead event that follows says the same). A failure is the
    // caller's, which asks again later.
    async readThread(rootId: string, replyId: string) {
      const mine = life;
      const lastReadMessageId = await markThreadRead(server.origin, await token(), rootId, replyId);
      if (mine.ended) return;
      const whole = !replyId;
      // The thread's screen may have closed meanwhile, its rows with it.
      const unsure = readLeavesUnsure(state, rootId, lastReadMessageId, whole);
      dispatch({ type: "threadRead", rootId, lastReadMessageId, whole });
      if (unsure) void askThreadLine(rootId);
    },

    // The reader's own mute of the channel (a conversation's too), or its
    // end: SetChannelMuted, then the header's channel muted or not (the
    // ChannelMuted event that follows says the same, where the socket is
    // up). Nothing changes before the server answers; a refusal is the
    // caller's to show, as the thread's below.
    async muteChannel(muted: boolean) {
      const mine = life;
      const changes = mine.muteChanges;
      try {
        await setChannelMuted(server.origin, await token(), channelId, muted);
      } catch (err) {
        if (mine.ended) return;
        if (ended(err)) dispatch({ type: "failed", outcome: "ended" });
        throw err;
      }
      const { header } = state;
      if (mine.ended || !header || header.channel.muted === muted) return;
      // An event that changed the mute meanwhile is the newer word (another
      // device's, after this one): the answer gives way to it. Any other
      // event (a rename, say) leaves the answer standing.
      if (mine.muteChanges !== changes) return;
      // A header read that left before this is out of date now.
      life.headerChanges++;
      dispatch({ type: "header", header: { ...header, channel: { ...header.channel, muted } } });
    },

    // The reader's own mute of the thread, or its end, as web sets it:
    // SetThreadMuted, then the root's summary muted (its count cleared)
    // or not (core/channelScreen `threadMuted`; the ThreadMuted event
    // that follows says the same). Nothing changes before the server
    // answers. A refusal is the caller's to show, and nothing once the
    // log has gone; one that means the sign-in has ended shows as such.
    async muteThread(rootId: string, muted: boolean) {
      const mine = life;
      try {
        await setThreadMuted(server.origin, await token(), rootId, muted);
      } catch (err) {
        if (mine.ended) return;
        if (ended(err)) dispatch({ type: "failed", outcome: "ended" });
        throw err;
      }
      if (!mine.ended) dispatch({ type: "threadMuted", rootId, muted });
    },

    // The reader's own message, quoting another when `to` names one, and
    // in a thread (the channel's timeline too, when asked) when it names
    // that: sent, then its answer merged like an event (the socket's copy
    // usually lands first; the log keeps one row either way). Nothing is
    // shown before the server answers. A refusal that means the channel
    // is gone or the sign-in has ended shows as such, like any other
    // request's, but a NotFound with a root or a quote named is checked
    // first (confirmGone). PermissionDenied (a block, an announcement
    // channel) is what the reader may do, not the channel: it and every
    // other failure are the caller's to show, and the composer puts the
    // draft, the files and the quote back.
    async send(content: string, to: SendTo = {}) {
      const mine = life;
      let message: Message;
      try {
        message = await sendMessage(server.origin, state.token, channelId, content, to);
      } catch (err) {
        if (!mine.ended && notFound(err) && (to.threadRootId || to.replyToMessageId)) {
          void confirmGone(mine, to.threadRootId ?? "");
        } else if (!denied(err)) {
          const outcome = outcomeOf(err);
          if (!mine.ended && outcome !== "failed") dispatch({ type: "failed", outcome });
        }
        throw err;
      }
      dispatch({ type: "sent", message });
    },

    // The reader's own reaction, as web toggles one: written to the held
    // row at once (core/channelScreen `reacted`, at the row's own seq, so
    // the reactions_changed that follows replaces it), then ToggleReaction,
    // whose answer is merged like a send's. An answer with no row is a
    // toggle saved whose reload failed (api/messages toggleReaction): the
    // patch stands, with no event to follow it, and nothing is said. A
    // refusal puts the reactions back, unless the row has moved on
    // meanwhile, and is the caller's to show; one that means the sign-in
    // has ended shows as such. Once the log has gone (mine.ended) the
    // answer, whichever it is, is nobody's, and a notice would land on
    // whatever screen came next.
    async react(message: Message, emoji: string) {
      const mine = life;
      const { header, token } = state;
      if (!header || !token) return;
      const before = message.reactions;
      const patch = (reactions: typeof before): ScreenAction => ({
        type: "reacted",
        messageId: message.id,
        seq: message.seq,
        reactions,
      });
      dispatch(patch(toggledReactions(before, emoji, header.myUserId)));
      let answer: Message | undefined;
      try {
        answer = await toggleReaction(server.origin, token, message.id, emoji);
      } catch (err) {
        if (mine.ended) return;
        dispatch(patch(before));
        if (ended(err)) dispatch({ type: "failed", outcome: "ended" });
        throw err;
      }
      if (answer && !mine.ended) dispatch({ type: "sent", message: answer });
    },

    // The reader's own delete, confirmed already: DeleteMessage, then the
    // held row hidden at once (core/channelScreen `deleted`), as the
    // message_deleted that follows makes it. A message already gone from
    // under the confirm (deleted elsewhere while it was open) is nothing to
    // ask for again. A refusal is the caller's to show, as above, and
    // nothing once the log has gone.
    async remove(message: Message) {
      const mine = life;
      const { token, log } = state;
      const held = log.rows.get(message.id);
      if (!token || (held && held.deleted)) return;
      try {
        await deleteMessage(server.origin, token, message.id);
      } catch (err) {
        if (mine.ended) return;
        if (ended(err)) dispatch({ type: "failed", outcome: "ended" });
        throw err;
      }
      if (!mine.ended) dispatch({ type: "deleted", messageId: message.id });
    },

    // A whole thread deleted by a moderator, confirmed already, as web's
    // thread panel does it: DeleteThread, then the held root hidden with
    // its replies line (core/channelScreen `threadDeleted`), as the root's
    // message_deleted that follows makes it. A root already deleted from
    // under the confirm is nothing to ask for again, as in `remove`.
    // Whether the thread went by this call is the answer, for the screen
    // to close on; a refusal is the caller's to show, and nothing once
    // the log has gone.
    async removeThread(rootId: string) {
      const mine = life;
      const { token, log } = state;
      const held = log.rows.get(rootId);
      if (!token || (held && held.deleted)) return false;
      try {
        await deleteThread(server.origin, token, rootId);
      } catch (err) {
        if (mine.ended) return false;
        if (ended(err)) dispatch({ type: "failed", outcome: "ended" });
        throw err;
      }
      if (mine.ended) return false;
      dispatch({ type: "threadDeleted", rootId });
      return true;
    },

    // The reader's own pin or unpin, as web marks one: written to the held
    // row at once (core/channelScreen `pinned`, at the row's own seq, so
    // the message_pinned that follows replaces it), then SetMessagePinned.
    // A refusal puts the flag back, unless the row has moved on meanwhile,
    // and is the caller's to show, as above.
    async pin(message: Message, pinned: boolean) {
      const mine = life;
      const { token } = state;
      if (!token) return;
      const patch = (value: boolean): ScreenAction => ({ type: "pinned", messageId: message.id, seq: message.seq, pinned: value });
      dispatch(patch(pinned));
      try {
        await setMessagePinned(server.origin, token, message.id, pinned);
      } catch (err) {
        if (mine.ended) return;
        dispatch(patch(!pinned));
        if (ended(err)) dispatch({ type: "failed", outcome: "ended" });
        throw err;
      }
    },

    // A link's card taken off a message, confirmed already: the
    // message_updated that follows draws the row without it. A refusal is
    // the caller's to show, as above.
    async dismissPreview(message: Message, url: string) {
      const mine = life;
      if (!state.token) return;
      try {
        await dismissLinkPreview(server.origin, state.token, message.id, url);
      } catch (err) {
        if (mine.ended) return;
        if (ended(err)) dispatch({ type: "failed", outcome: "ended" });
        throw err;
      }
    },

    // The reader's own message with new words: EditMessage, then its answer
    // merged like a send's (the message_updated that follows says the same
    // at the same seq; either order leaves one row). Nothing is shown
    // before the server answers. A refusal is the caller's to show and is
    // always thrown, as a send's is, so one landing after the log has gone
    // is never taken for a save; one that means the sign-in has ended
    // shows as such while the log is still held.
    async edit(messageId: string, content: string) {
      const mine = life;
      let message: Message;
      try {
        message = await editMessage(server.origin, state.token, messageId, content);
      } catch (err) {
        if (!mine.ended && ended(err)) dispatch({ type: "failed", outcome: "ended" });
        throw err;
      }
      if (!mine.ended) dispatch({ type: "sent", message });
    },

    // The reader's own poll (posted, above).
    createPoll(question: string, options: string[], multiple: boolean) {
      return posted(() => polls.createPoll(server.origin, state.token, channelId, question, options, multiple));
    },

    // A time poll ("Find a time"), the same way: its times as instants
    // (core/timePollForm timePollRequest), never with options.
    createTimePoll(question: string, times: Timestamp[], multiple: boolean) {
      return posted(() => polls.createTimePoll(server.origin, state.token, channelId, question, times, multiple));
    },

    // The reader's whole selection on a poll (core/polls nextSelection):
    // nothing is written to the held row before the server answers, and
    // the answer, the poll as it now stands, is merged like a send's. It
    // is what settles a vote that changed nothing, which no event
    // follows. A refusal is the caller's to show, as above, and nothing
    // once the log has gone.
    async vote(message: Message, optionIds: number[]) {
      const mine = life;
      let answer: Message | undefined;
      try {
        answer = await polls.setPollVote(server.origin, state.token, message.id, optionIds);
      } catch (err) {
        if (mine.ended) return;
        if (ended(err)) dispatch({ type: "failed", outcome: "ended" });
        throw err;
      }
      if (answer && !mine.ended) dispatch({ type: "sent", message: answer });
    },

    // The reader's answer to an event (core/scheduledEvents
    // nextEventResponse), the way a vote goes: nothing is written to the
    // held row before the server answers, and the answer, the card as it
    // now stands, is merged like a send's. A refusal is the caller's to
    // show, and nothing once the log has gone.
    async respond(message: Message, response: EventResponse) {
      const mine = life;
      let answer: Message | undefined;
      try {
        answer = await events.setEventResponse(server.origin, state.token, message.id, response);
      } catch (err) {
        if (mine.ended) return;
        if (ended(err)) dispatch({ type: "failed", outcome: "ended" });
        throw err;
      }
      if (answer && !mine.ended) dispatch({ type: "sent", message: answer });
    },

    // The reader's own event (core/eventForm eventRequest), as their own
    // poll is (posted, above). The request's channel is this log's.
    createEvent(request: Omit<EventRequest, "channelId">) {
      return posted(() => events.createEvent(server.origin, state.token, { ...request, channelId }));
    },

    // The reader's edit of their own event (core/eventEdit eventUpdate):
    // nothing is written to the held row before the server answers, and
    // the answer, the card as it now stands, is merged like a send's; a
    // change line, when the time or place changed, arrives as its own
    // message_created. A refusal is thrown for the form to show, as a
    // create's is.
    async updateEvent(update: EventUpdate) {
      const mine = life;
      let answer: Message | undefined;
      try {
        answer = await events.updateEvent(server.origin, state.token, update);
      } catch (err) {
        if (!mine.ended && ended(err)) dispatch({ type: "failed", outcome: "ended" });
        throw err;
      }
      if (answer && !mine.ended) dispatch({ type: "sent", message: answer });
    },

    // Cancels an event, confirmed already, the way a poll is closed: the
    // answer is the cancelled card, merged like a send's; the line saying
    // so arrives as its own message_created. A refusal is the caller's to
    // show, and nothing once the log has gone.
    async cancelEvent(message: Message) {
      const mine = life;
      let answer: Message | undefined;
      try {
        answer = await events.cancelEvent(server.origin, state.token, message.id);
      } catch (err) {
        if (mine.ended) return;
        if (ended(err)) dispatch({ type: "failed", outcome: "ended" });
        throw err;
      }
      if (answer && !mine.ended) dispatch({ type: "sent", message: answer });
    },

    // Closes a poll for good: the answer is the closed poll, merged like a
    // send's; the closing row arrives as its own message_created. A
    // refusal is the caller's to show, as above, and nothing once the log
    // has gone.
    async closePoll(message: Message) {
      const mine = life;
      let answer: Message | undefined;
      try {
        answer = await polls.closePoll(server.origin, state.token, message.id);
      } catch (err) {
        if (mine.ended) return;
        if (ended(err)) dispatch({ type: "failed", outcome: "ended" });
        throw err;
      }
      if (answer && !mine.ended) dispatch({ type: "sent", message: answer });
    },

    // A file picked in the composer, uploaded for this channel (api/files)
    // for a send to claim by id, stopped by the options' signal. Nothing
    // reaches the log; a refusal is the composer's to show on the file.
    upload(file: LocalFile, options?: UploadOptions): Promise<UploadedFile> {
      return uploadAttachment(server.origin, state.token, channelId, file, options);
    },

    // An upload in parts that failed and will not be tried again, removed
    // from the server.
    cancelUpload(uploadId: string): void {
      void cancelUpload(server.origin, state.token, uploadId);
    },
  };
  return self;
}
