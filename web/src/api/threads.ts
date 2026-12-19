import { timestampMs } from "@bufbuild/protobuf/wkt";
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
  ActivityRead,
  ServerEvent,
  ThreadChanged,
} from "../gen/stoop/realtime/v1/realtime_pb";
import { useSidePanelStore } from "../stores/sidePanel";
import { refetchActivity } from "./activity";
import { applyEvent, patchThread, patchThreads, readRow } from "./channelLog";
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

// Activity read, here or on another device. Its badges say what is still
// unread: no For you alert means no conversation has an unread item, a
// thread's in one included, and no Threads alert means no thread in a
// space has a mention or reply left. Those lines are no longer at the
// reader; the counts stay, as the thread markers did not move. A line it
// cannot settle waits for the next page.
export function applyActivityRead(read: ActivityRead) {
  patchThreads(
    (root) =>
      !!root.thread?.atYou &&
      (root.spaceId === "" ? !read.forYouAlert : !read.threadsAlert),
    { atYou: false },
  );
}

// A conversation read to marker reads every item at or before it, thread
// replies included (MarkChannelActivityRead): a line in it whose newest
// reply is no later than the marker is no longer at the reader. Nothing
// when the marker's row is not held.
export function applyConversationRead(channelId: string, markerId: string) {
  const marker = readRow(channelId, markerId);
  if (!marker?.createdAt) return;
  const readTo = timestampMs(marker.createdAt);
  patchThreads(
    (root) =>
      !!root.thread?.atYou &&
      !!root.thread.lastReplyAt &&
      timestampMs(root.thread.lastReplyAt) <= readTo,
    { atYou: false },
    channelId,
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
