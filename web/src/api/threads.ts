import type { QueryClient } from "@tanstack/react-query";
import {
  mutedOverlay,
  noteOf,
  type ReplyNote,
  readOverlay,
  viewerHalfAfter,
  withNote,
} from "../core/threadUnread";
import type { GetMeResponse } from "../gen/stoop/auth/v1/auth_pb";
import type { Message } from "../gen/stoop/chat/v1/message_pb";
import type {
  ServerEvent,
  ThreadChanged,
} from "../gen/stoop/realtime/v1/realtime_pb";
import { useSidePanelStore } from "../stores/sidePanel";
import { refetchActivity } from "./activity";
import {
  applyEvent,
  patchThread,
  readRow,
  useChannelLogStore,
} from "./channelLog";
import { chatClient } from "./clients";

// A thread's summary as this person sees it: the shared half comes from
// ThreadChanged, and participating, muted, unreadCount and atYou are
// theirs, filled by ListMessages and kept here, patched on the held root
// with no seq (channelLog patchThread). docs/architecture/messaging.md → Threads.

// What a new reply meant for this person, by root (core/threadUnread
// noteOf): MessageCreated lands before its ThreadChanged, which then
// counts them in or turns the line to them.
const noted = new Map<string, ReplyNote>();

export function noteMentionInThread(
  queryClient: QueryClient,
  message: Message,
  fromBlocked = false,
) {
  const me = queryClient.getQueryData<GetMeResponse>(["me"])?.user?.id;
  const note = noteOf(message, me, fromBlocked);
  const rootId = message.threadRootId;
  if (note) noted.set(rootId, withNote(noted.get(rootId), note));
}

// A new summary from ThreadChanged: the log takes the shared half at the
// event's seq, keeping this person's half; then that half moves on. A
// reply by someone else adds to the count of a thread they are in and
// haven't muted, and one at them turns its line to them; reading it
// (MarkThreadRead → ThreadRead) clears both. An event the log did not
// apply (stale, or the root not held) changes nothing, so a catch-up's
// copy of the root is never counted twice.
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
    noted.delete(rootId);
    return;
  }
  const me = queryClient.getQueryData<GetMeResponse>(["me"])?.user?.id;
  const half = viewerHalfAfter(root, next, me, noted.get(rootId));
  noted.delete(rootId);
  patchThread(channelId, rootId, half);
}

export function applyThreadMuted(
  queryClient: QueryClient,
  channelId: string,
  rootId: string,
  muted: boolean,
) {
  patchThread(channelId, rootId, mutedOverlay(muted));
  queryClient.invalidateQueries({ queryKey: ["threadMutes"] });
  refetchActivity(queryClient);
}

export function applyThreadRead(channelId: string, rootId: string) {
  patchThread(channelId, rootId, readOverlay);
}

// Reads that take a thread's mention and reply items without moving its
// marker (Activity's, a channel marker passing them) can leave a line no
// longer at the reader, and only the server knows which. Each held root
// at the reader, in channelId or in every held log, is asked for again
// (ListMessages around it), a burst of reads gathered into one round. An
// answer only ever turns atYou off, and only while the root is as it was
// asked: a ThreadRead may already have cleared it, and a newer reply may
// have turned it on since.
const RECHECK_MS = 250;
const toRecheck = new Map<string, { channelId: string; root: Message }>();
let recheckTimer: ReturnType<typeof setTimeout> | undefined;

export function recheckAtYou(channelId?: string) {
  const { logs } = useChannelLogStore.getState();
  for (const [id, log] of Object.entries(logs)) {
    if (channelId && id !== channelId) continue;
    for (const root of log.rows.values()) {
      if (root.thread?.atYou)
        toRecheck.set(`${id}/${root.id}`, { channelId: id, root });
    }
  }
  if (toRecheck.size > 0 && !recheckTimer) {
    recheckTimer = setTimeout(recheck, RECHECK_MS);
  }
}

async function recheck() {
  recheckTimer = undefined;
  const asked = [...toRecheck.values()];
  toRecheck.clear();
  await Promise.all(
    asked.map(async ({ channelId, root }) => {
      try {
        const res = await chatClient.listMessages({
          channelId,
          aroundId: root.id,
          limit: 1,
        });
        const answer = res.messages.find((row) => row.id === root.id);
        if (!answer || answer.thread?.atYou) return;
        if (readRow(channelId, root.id) !== root) return;
        patchThread(channelId, root.id, { atYou: false });
      } catch {
        // The next page puts it right.
      }
    }),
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

export async function markThreadRead(channelId: string, rootId: string) {
  await chatClient.markThreadRead({ messageId: rootId });
  applyThreadRead(channelId, rootId);
}

// The thread the side panel shows, if any.
export function openThreadRootId(): string | undefined {
  const open = useSidePanelStore.getState().open;
  return open?.kind === "thread" ? open.params.rootId : undefined;
}
