import type { QueryClient } from "@tanstack/react-query";
import {
  asksAtYou,
  mutedOverlay,
  namesMe,
  readOverlay,
  viewerHalfAfter,
} from "../core/threadUnread";
import type { GetMeResponse } from "../gen/stoop/auth/v1/auth_pb";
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
  patchThread,
  readRow,
  useChannelLogStore,
} from "./channelLog";
import { epochOf } from "./channelLogStore";
import { chatClient } from "./clients";

// A thread's summary as this person sees it: the shared half comes from
// ThreadChanged, and participating, muted, unreadCount and atYou are
// theirs, filled by ListMessages and kept here, patched on the held root
// with no seq (channelLog patchThread). atYou is only ever the server's:
// this file decides when to ask for it again (recheckAtYou).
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
// haven't muted; reading it (MarkThreadRead → ThreadRead) clears it. A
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
  applyEvent(event);
  const after = readRow(channelId, rootId);
  const applied = !!root && !!after && after !== root;
  if (!applied || !next) {
    namedIn.delete(rootId);
    return;
  }
  const me = queryClient.getQueryData<GetMeResponse>(["me"])?.user?.id;
  const half = viewerHalfAfter(root, next, me, namedIn.has(rootId));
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
  // A mute clears the line, and an older answer must not light it again;
  // unmuting asks, as items from before the mute may still be unread.
  if (muted) noteRead(channelId, rootId);
  else askAtYou(channelId, rootId);
  queryClient.invalidateQueries({ queryKey: ["threadMutes"] });
  refetchActivity(queryClient);
}

// A ThreadRead: the line as the server left it after the read, which can
// stop short of the newest reply. This device's own read changes the line
// only through its event, which comes in order with the thread's other
// events; the MarkThreadRead answer could come after a later reply's.
export function applyThreadRead(read: ThreadRead) {
  patchThread(read.channelId, read.rootMessageId, readOverlay(read));
  noteRead(read.channelId, read.rootMessageId);
}

// Whether the server says a held root's line is at the reader: an unread
// mention of them or reply to them in the thread, the same test as its
// Activity card. Asked (ListMessages around the root) when it may have
// changed: a mention or reply item written for them in the thread
// (ActivityItemCreated), a reply gone, a read that takes items without
// moving the thread's marker (Activity's, a channel marker's), an
// unmute, a block. The answer sets atYou either way and never touches
// the count.
//
// Per root at most one request is out; a trigger meanwhile asks once more
// when it lands. Triggers within RECHECK_MS go out together, and the root
// is read when the request goes. A thread read or mute while a request is
// out wins over its answer, which was worked out before it, and so does
// the log being forgotten (its epoch moves on). Nothing here outlives the
// requests it is about.
const RECHECK_MS = 250;
const waiting = new Map<string, { channelId: string; rootId: string }>();
const inFlight = new Set<string>();
const again = new Set<string>();
const readWhileOut = new Set<string>();
let timer: ReturnType<typeof setTimeout> | undefined;

const key = (channelId: string, rootId: string) => `${channelId}/${rootId}`;

// Whether a lookup for the root is waiting to go or out.
function asking(channelId: string, rootId: string) {
  const at = key(channelId, rootId);
  return waiting.has(at) || inFlight.has(at);
}

function noteRead(channelId: string, rootId: string) {
  const at = key(channelId, rootId);
  if (inFlight.has(at)) readWhileOut.add(at);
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
    const res = await chatClient.listMessages({
      channelId,
      aroundId: rootId,
      limit: 1,
    });
    const answer = res.messages.find((row) => row.id === rootId);
    if (answer && !readWhileOut.has(at) && epochOf(channelId) === epoch) {
      patchThread(channelId, rootId, { atYou: !!answer.thread?.atYou });
    }
  } catch {
    // The next page puts it right.
  } finally {
    inFlight.delete(at);
    readWhileOut.delete(at);
    if (again.delete(at)) askAtYou(channelId, rootId);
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
// (applyThreadRead).
export async function markThreadRead(rootId: string, replyId: string) {
  await chatClient.markThreadRead({ messageId: rootId, replyId });
}

// The thread the side panel shows, if any.
export function openThreadRootId(): string | undefined {
  const open = useSidePanelStore.getState().open;
  return open?.kind === "thread" ? open.params.rootId : undefined;
}
