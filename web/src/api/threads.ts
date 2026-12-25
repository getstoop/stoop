import type { QueryClient } from "@tanstack/react-query";
import { refreshed, type View } from "../core/channelLog";
import { dmIsOneToOne } from "../core/dms";
import {
  asksAtYou,
  mutedOverlay,
  namesMe,
  readOverlay,
  viewerHalfAfter,
} from "../core/threadUnread";
import type { GetMeResponse } from "../gen/stoop/auth/v1/auth_pb";
import type { ListMessagesResponse } from "../gen/stoop/chat/v1/chat_pb";
import type { Message } from "../gen/stoop/chat/v1/message_pb";
import type {
  ServerEvent,
  ThreadChanged,
} from "../gen/stoop/realtime/v1/realtime_pb";
import { useConnectionStore } from "../stores/connection";
import { useSidePanelStore } from "../stores/sidePanel";
import { refetchActivity } from "./activity";
import {
  applyEvent,
  catchUp,
  holdRow,
  patchThread,
  readRow,
  useChannelLogStore,
} from "./channelLog";
import { REQUEST_TIMEOUT_MS } from "./channelLogCatchUp";
import {
  epochOf,
  hasOpened,
  readThreadItems,
  readView,
  updateLog,
} from "./channelLogStore";
import { chatClient } from "./clients";
import { cachedDM } from "./dms";
import { hasAttention } from "./notifications";

// A thread's summary as this person sees it: the shared half comes from
// ThreadChanged, and participating, muted, unreadCount, atYou and
// lastReadMessageId are theirs, filled by ListMessages and kept here,
// patched on the held root with no seq (channelLog patchThread). atYou is
// only ever the server's: this file decides when to ask for it again
// (recheckAtYou), and asks for the count again too after a reconnect
// (recheckAfterReconnect).
// docs/architecture/messaging.md → Threads.

// Threads a new reply named this person in, by root: MessageCreated lands
// before its ThreadChanged, which then counts them in (the server counts
// a named mention as taking part; @channel and @here don't).
const namedIn = new Set<string>();

export function noteMentionInThread(
  queryClient: QueryClient,
  message: Message,
) {
  const me = queryClient.getQueryData<GetMeResponse>(["me"])?.user?.id;
  if (namesMe(message, me) && message.threadRootId) {
    namedIn.add(message.threadRootId);
  }
}

// A new summary from ThreadChanged: the log takes the shared half at the
// event's seq, keeping this person's half; then that half moves on. A
// reply by someone else adds to the count of a thread they are in, or of
// any in a one-to-one conversation, unless they muted it or it is read as
// it lands (isReadingThread); reading it (MarkThreadRead → ThreadRead)
// clears it. A reply gone while the line shows unread asks the server
// (asksAtYou). An event the log did not apply (stale, or the root not
// held) changes nothing, so a catch-up's copy of the root is never counted
// twice.
export function applyThreadChanged(
  queryClient: QueryClient,
  event: ServerEvent,
  change: ThreadChanged,
) {
  const { channelId, rootMessageId: rootId, thread: next } = change;
  const root = readRow(channelId, rootId);
  applyEvent(event);
  const after = readRow(channelId, rootId);
  const applied = !!root && !!after && after !== root;
  if (!applied || !next) {
    namedIn.delete(rootId);
    return;
  }
  const me = queryClient.getQueryData<GetMeResponse>(["me"])?.user?.id;
  const half = viewerHalfAfter(
    root,
    next,
    me,
    namedIn.has(rootId),
    dmIsOneToOne(cachedDM(queryClient, channelId)),
  );
  namedIn.delete(rootId);
  // Seen as it landed: shown read at once, and the open thread's hook tells
  // the server (useMarkThreadRead).
  if (isReadingThread(channelId, rootId)) {
    half.unreadCount = 0;
    half.atYou = false;
  }
  patchThread(channelId, rootId, half);
  // A lookup out may have been answered before the replies changed.
  const recount = next.replyCount !== root.thread?.replyCount;
  if (asksAtYou(root, next, half) || (recount && asking(channelId, rootId))) {
    askAtYou(channelId, rootId);
  }
}

export function applyThreadMuted(
  queryClient: QueryClient,
  channelId: string,
  rootId: string,
  muted: boolean,
) {
  patchThread(channelId, rootId, mutedOverlay(muted));
  // Either way an older answer must not undo it: a mute clears the line,
  // and unmuting asks, as items from before the mute may still be unread.
  noteChanged(channelId, rootId);
  if (!muted) askAtYou(channelId, rootId);
  queryClient.invalidateQueries({ queryKey: ["threadMutes"] });
  refetchActivity(queryClient);
}

// The reader's marker in a thread moved, here or on another device, maybe
// not to its newest reply: one that arrived out of view is still unread.
// Known here only while the open thread's window reaches the newest: then
// the count is kept until the server says what is left of it. Otherwise it
// is cleared, as most reads are of all of it, and the server asked too.
export function applyThreadRead(
  channelId: string,
  rootId: string,
  lastReadMessageId: string,
) {
  const held = readRow(channelId, rootId)?.thread;
  // Told already, by the event or by the answer to our own read: a reply
  // since then is not in it.
  if (!held || held.lastReadMessageId >= lastReadMessageId) return;
  const view = readView({ channelId, rootId });
  const live = hasOpened(view) && !view?.hasNewer;
  const newestId = readThreadItems(channelId, rootId).at(-1)?.id ?? "";
  const behind = live && newestId > lastReadMessageId;
  patchThread(
    channelId,
    rootId,
    behind ? { lastReadMessageId } : readOverlay(lastReadMessageId),
  );
  noteChanged(channelId, rootId);
  if (held.unreadCount > 0 && (behind || !live)) askAtYou(channelId, rootId);
}

// Whether the server says a held root's line is at the reader: an unread
// mention of them or reply to them in the thread, the same test as its
// Activity card. Asked (ListMessages around the root) when it may have
// changed: a mention or reply item written for them in the thread
// (ActivityItemCreated), a reply gone while the line shows unread (it may
// have been the unread one, so for the count as well), a read that takes
// items without moving the thread's marker (Activity's, a channel marker's), an
// unmute, a block; and, for the count as well, a read that may have
// stopped short of the newest reply (applyThreadRead) and a reconnect
// (recheckAfterReconnect). The answer sets atYou either way, and the rest
// of the reader's half when it counts the replies held (settleAnswer).
//
// Per root at most one request is out; a trigger meanwhile asks once more
// when it lands. Triggers within RECHECK_MS go out together, and the root
// is read when the request goes. A thread read, mute or unmute while a
// request is out wins over its answer, which was worked out before it, and so does
// the log being forgotten (its epoch moves on). Nothing here outlives the
// requests it is about.
const RECHECK_MS = 250;
const waiting = new Map<string, { channelId: string; rootId: string }>();
const inFlight = new Set<string>();
const again = new Set<string>();
const changedWhileOut = new Set<string>();
let timer: ReturnType<typeof setTimeout> | undefined;

const key = (channelId: string, rootId: string) => `${channelId}/${rootId}`;

// Whether a lookup for the root is waiting to go or out.
function asking(channelId: string, rootId: string) {
  const at = key(channelId, rootId);
  return waiting.has(at) || inFlight.has(at);
}

// The reader's half changed here (a read, a mute, an unmute) while a
// lookup may be out: its answer, worked out before, is dropped.
function noteChanged(channelId: string, rootId: string) {
  const at = key(channelId, rootId);
  if (inFlight.has(at)) changedWhileOut.add(at);
}

export function askAtYou(channelId: string, rootId: string) {
  const at = key(channelId, rootId);
  if (inFlight.has(at)) {
    again.add(at);
    return;
  }
  waiting.set(at, { channelId, rootId });
  timer ??= setTimeout(sendAsks, RECHECK_MS);
}

function sendAsks() {
  timer = undefined;
  const asks = [...waiting.values()];
  waiting.clear();
  for (const { channelId, rootId } of asks) void ask(channelId, rootId);
}

async function ask(channelId: string, rootId: string) {
  const at = key(channelId, rootId);
  if (!readRow(channelId, rootId)?.thread) return;
  inFlight.add(at);
  const epoch = epochOf(channelId);
  try {
    const res = await chatClient.listMessages(
      { channelId, aroundId: rootId, limit: 1 },
      { timeoutMs: REQUEST_TIMEOUT_MS },
    );
    const answer = res.messages.find((row) => row.id === rootId);
    if (answer && !changedWhileOut.has(at) && epochOf(channelId) === epoch) {
      settleAnswer(channelId, answer, res);
    }
  } catch {
    // Left as held: the next trigger for the root, a page that holds it,
    // or the next reconnect's recheck asks again.
  } finally {
    inFlight.delete(at);
    changedWhileOut.delete(at);
    if (again.delete(at)) askAtYou(channelId, rootId);
  }
}

// The server's root into the held one. A root the server holds at a
// higher seq is newer than the log's (its ThreadChanged is on the way), so
// it is taken whole, as a page's, and the event, at the same seq, then
// adds nothing. Otherwise atYou is taken, and the rest of the reader's
// half (the count, and a mute from another device that would count the
// next reply) only when the answer counts the replies the held root does:
// a ThreadChanged while it was out moved the held count past it, and
// asked again.
function settleAnswer(
  channelId: string,
  answer: Message,
  res: ListMessagesResponse,
) {
  const held = readRow(channelId, answer.id);
  if (!held) return;
  if (answer.seq > held.seq) {
    updateLog(channelId, (log) => refreshed(log, res));
    return;
  }
  if (!takeViewerHalf(channelId, answer)) {
    patchThread(channelId, answer.id, { atYou: !!answer.thread?.atYou });
  }
}

// The reader's half of a root the server answered with, into the held one;
// false, and nothing taken, when the two count different replies.
function takeViewerHalf(channelId: string, { id, thread }: Message): boolean {
  const held = readRow(channelId, id)?.thread;
  if (thread?.replyCount !== held?.replyCount) return false;
  if (thread) {
    const { participating, muted, unreadCount, atYou, lastReadMessageId } =
      thread;
    patchThread(channelId, id, {
      participating,
      muted,
      unreadCount,
      atYou,
      lastReadMessageId,
    });
  }
  return true;
}

// A thread's root fetched for the panel, into the log with the reader's
// half, which holdRow leaves as held: an event (an old message edited)
// brings a root with that half empty. A read or a reply landed since the
// fetch is not in it, so the server is asked again.
export function holdThreadRoot(channelId: string, root: Message) {
  holdRow(channelId, root);
  const marker = readRow(channelId, root.id)?.thread?.lastReadMessageId ?? "";
  const readSince = marker > (root.thread?.lastReadMessageId ?? "");
  if (readSince || !takeViewerHalf(channelId, root)) {
    askAtYou(channelId, root.id);
  }
}

// The held roots whose line is at the reader, or may be once an answer
// out for it lands, in channelId or in every held log, that pick keeps,
// each asked about again.
export function recheckAtYou(
  channelId?: string,
  pick: (root: Message, rows: ReadonlyMap<string, Message>) => boolean = () =>
    true,
) {
  const { logs } = useChannelLogStore.getState();
  for (const [id, log] of Object.entries(logs)) {
    if (channelId && id !== channelId) continue;
    for (const root of log.rows.values()) {
      if ((root.thread?.atYou || asking(id, root.id)) && pick(root, log.rows)) {
        askAtYou(id, root.id);
      }
    }
  }
}

// The socket is back. A thread read or muted elsewhere while it was down
// moved no seq, so the catch-up brings nothing for it, and a page asked
// again covers only the newest rows: once a log is caught up, every held
// root whose line shows unread or is at the reader is asked about, wherever
// it sits in the channel.
export function recheckAfterReconnect() {
  for (const channelId of Object.keys(useChannelLogStore.getState().logs)) {
    const epoch = epochOf(channelId);
    void catchUp(channelId).then(() => {
      const log = useChannelLogStore.getState().logs[channelId];
      if (!log || epochOf(channelId) !== epoch) return;
      for (const root of log.rows.values()) {
        if (root.thread?.unreadCount || root.thread?.atYou) {
          askAtYou(channelId, root.id);
        }
      }
    });
  }
}

// A channel's marker moved. It reads only the items about replies also
// sent there, so in a space channel only roots with one held are asked
// about; in a conversation every root at the reader is.
export function recheckAfterChannelRead(channelId: string, spaceId: string) {
  recheckAtYou(
    channelId,
    spaceId === ""
      ? undefined
      : (root, rows) => {
          for (const row of rows.values()) {
            if (row.inChannel && row.threadRootId === root.id) return true;
          }
          return false;
        },
  );
}

export async function setThreadMuted(
  queryClient: QueryClient,
  channelId: string,
  rootId: string,
  muted: boolean,
) {
  await chatClient.setThreadMuted({ messageId: rootId, muted });
  applyThreadMuted(queryClient, channelId, rootId, muted);
}

// What reads a thread up to a newest reply the client doesn't know the id
// of: the server's own newest. After every reply's id.
const NEWEST_REPLY = "newest";

// The open thread's newest reply: `held`, in its window, "" for none, and
// `ofThread`, the thread's own, known only to a window that reaches it.
export function newestReply(
  items: Message[],
  rootId: string,
  view: View | undefined,
): { held: string; ofThread: string } {
  const last = items.at(-1)?.id;
  const held = last && last !== rootId ? last : "";
  return { held, ofThread: view?.hasNewer ? NEWEST_REPLY : held };
}

// Moves the server's read marker in a thread to the open thread's
// readTarget (api/unreads.ts).
export async function markThreadRead(
  channelId: string,
  rootId: string,
  target: string,
) {
  const res = await chatClient.markThreadRead({
    messageId: rootId,
    replyId: target === NEWEST_REPLY ? "" : target,
  });
  applyThreadRead(channelId, rootId, res.lastReadMessageId);
}

// Whether a reply landing in the thread is read as it lands: the side panel
// shows the thread, at the bottom of a window that reaches its newest
// reply, and the page has attention.
export function isReadingThread(channelId: string, rootId: string): boolean {
  const { open } = useSidePanelStore.getState();
  if (open?.kind !== "thread" || open.params.rootId !== rootId) return false;
  const view = readView({ channelId, rootId });
  return (
    hasOpened(view) &&
    !view?.hasNewer &&
    useConnectionStore.getState().threadAtBottom &&
    hasAttention()
  );
}
