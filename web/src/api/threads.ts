import type { QueryClient } from "@tanstack/react-query";
import { refreshed } from "../core/channelLog";
import {
  asksAtYou,
  mutedOverlay,
  namesMe,
  readCovering,
  viewerHalfAfter,
  withThreadRead,
} from "../core/threadUnread";
import type { GetMeResponse } from "../gen/stoop/auth/v1/auth_pb";
import type { ListMessagesResponse } from "../gen/stoop/chat/v1/chat_pb";
import type { Message } from "../gen/stoop/chat/v1/message_pb";
import type {
  ServerEvent,
  ThreadChanged,
  ThreadRead,
} from "../gen/stoop/realtime/v1/realtime_pb";
import { useSidePanelStore } from "../stores/sidePanel";
import { refetchActivity } from "./activity";
import {
  applyEvent,
  catchUp,
  patchThread,
  readRow,
  useChannelLogStore,
} from "./channelLog";
import { REQUEST_TIMEOUT_MS } from "./channelLogCatchUp";
import { epochOf, logOf, updateLog } from "./channelLogStore";
import { chatClient } from "./clients";

// A thread's summary as this person sees it: the shared half comes from
// ThreadChanged, and participating, muted, unreadCount and atYou are
// theirs, filled by ListMessages and kept here, patched on the held root
// with no seq (channelLog patchThread). atYou is only ever the server's:
// this file decides when to ask for it again (recheckAtYou), and asks for
// the count again too after a reconnect (recheckAfterReconnect).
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
// reply by someone else adds to the count of a thread they are in and
// haven't muted, unless a ThreadRead that came first counted it; a read
// sets the count as the server says (applyThreadRead). A
// reply gone while the line is at them asks the server (asksAtYou). An
// event the log did not apply (stale, or the root not held) changes
// nothing, so a catch-up's copy of the root is never counted twice.
export function applyThreadChanged(
  queryClient: QueryClient,
  event: ServerEvent,
  change: ThreadChanged,
) {
  const { channelId, rootMessageId: rootId, thread: next } = change;
  const root = readRow(channelId, rootId);
  const held = logOf(channelId);
  // A ThreadRead that came first may have counted this change already.
  const covering = held && readCovering(held, rootId, change.seq);
  applyEvent(event);
  const after = readRow(channelId, rootId);
  const applied = !!root && !!after && after !== root;
  if (!applied || !next) {
    namedIn.delete(rootId);
    return;
  }
  const me = queryClient.getQueryData<GetMeResponse>(["me"])?.user?.id;
  const half = viewerHalfAfter(root, next, me, namedIn.has(rootId), covering);
  namedIn.delete(rootId);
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

// A ThreadRead: the line as the server left it after the read, which can
// stop short of the newest reply. This device's own read changes the line
// only through its event, which comes in order with the thread's other
// events; the MarkThreadRead answer could come after a later reply's.
//
// Its count is as of the root's seq. Below the held root's, the log has
// taken a thread change the count does not include (the two events
// crossed between the server's commits and its publishing): the count
// stays as held and the server is asked. Either way a lookup out was
// worked out before the read, and its answer is dropped.
export function applyThreadRead(read: ThreadRead) {
  const { channelId, rootMessageId: rootId } = read;
  let recheck = false;
  updateLog(channelId, (log) => {
    const taken = withThreadRead(log, read);
    recheck = taken.recheck;
    return taken.log;
  });
  noteChanged(channelId, rootId);
  if (recheck) askAtYou(channelId, rootId);
}

// Whether the server says a held root's line is at the reader: an unread
// mention of them or reply to them in the thread, the same test as its
// Activity card. Asked (ListMessages around the root) when it may have
// changed: a mention or reply item written for them in the thread
// (ActivityItemCreated), a reply gone, a read that takes items without
// moving the thread's marker (Activity's, a channel marker's), an
// unmute, a block; and, for the count as well, a reconnect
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
  const thread = answer.thread;
  if (!thread || thread.replyCount !== held.thread?.replyCount) {
    patchThread(channelId, answer.id, { atYou: !!thread?.atYou });
    return;
  }
  const { participating, muted, unreadCount, atYou } = thread;
  patchThread(channelId, answer.id, {
    participating,
    muted,
    unreadCount,
    atYou,
  });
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

// A channel's marker moved. A conversation's reads every item at or
// before it, thread replies included; a space channel's only those about
// replies also sent there, so only roots with one held are asked about.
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

// Reads a thread up to replyId, the newest reply its panel draws; the
// server's marker never moves back. Its ThreadRead sets the line
// (applyThreadRead). With no answer by REQUEST_TIMEOUT_MS it has failed,
// as markChannelRead.
export async function markThreadRead(rootId: string, replyId: string) {
  await chatClient.markThreadRead(
    { messageId: rootId, replyId },
    { timeoutMs: REQUEST_TIMEOUT_MS },
  );
}

// The thread the side panel shows, if any.
export function openThreadRootId(): string | undefined {
  const open = useSidePanelStore.getState().open;
  return open?.kind === "thread" ? open.params.rootId : undefined;
}
