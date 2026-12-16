import { timestampNow } from "@bufbuild/protobuf/wkt";
import { isSystemRow } from "@stoop/core/systemMessages";
import { isOwnSend } from "@stoop/core/unreads";
import { type ActivityCard, ActivityCardKind, ActivityTab } from "@stoop/gen/stoop/chat/v1/activity_pb";
import type { Message } from "@stoop/gen/stoop/chat/v1/message_pb";
import type { ActivityCounts } from "../api/activity";
import type { ServerEvent } from "@stoop/gen/stoop/realtime/v1/realtime_pb";

// The store's rules (ActivityProvider) that draw nothing: which events
// ask for the cards again, and what a read the server took does to the
// cards held until that refetch lands. Nothing else is merged on the
// phone: every change is a refetch of the open tab and the counts.

// Events come in bursts (a live conversation, a reconnect), so the
// refetch they ask for waits until they stop.
export const ACTIVITY_REFETCH_MS = 300;

// Whether an event may have changed the cards or the counts: an item
// arrived; a read marker moved, on this phone or another device, which
// reads the activity it passed; the reader's own post moved one
// (readsOwnPost); a message, channel or space went, taking its items
// with it (a thread's root deleted with its replies comes as an update);
// a mute hides a place; or the reader's role in a space, or their
// membership, changed what they may read. The socket's Ready is the
// provider's own.
export function refetchesActivity(event: ServerEvent, readerId: string | undefined): boolean {
  const payload = event.payload;
  switch (payload.case) {
    case "activityItemCreated":
    case "channelRead":
    case "threadRead":
    case "messageDeleted":
    case "channelDeleted":
    case "spaceDeleted":
    case "channelMuted":
    case "spaceMuted":
    case "threadMuted":
      return true;
    case "messageUpdated":
      return payload.value.deleted;
    case "messageCreated":
      return readsOwnPost(payload.value, readerId);
    case "memberRoleChanged":
    case "memberRemoved":
      return readerId !== undefined && payload.value.userId === readerId;
    default:
      return false;
  }
}

// Whether a new row is the reader's own post, which moves their marker
// (the channel's, or the thread's for a reply) without a read event. A
// quiet system message recording the reader's own action (a rename, a
// topic) is not a send; a row that is not quiet (a poll, or its closing
// row) moves its author's marker as a send does (CreatePoll, ClosePoll).
// A reminder of theirs that the server delivered moves no marker
// (isOwnSend).
export function readsOwnPost(message: Message, readerId: string | undefined): boolean {
  if (isSystemRow(message) && message.quiet) return false;
  return isOwnSend(message, readerId);
}

// What a read reads: items by id, one tab's (Mark all read), or a
// thread by its marker.
export type CardsRead = { ids: string[] } | { tab: ActivityTab } | { threadRootId: string };

// One tab's cards after a read the server took, so what was read leaves
// New at once, whether or not the refetch that follows lands: the items
// read are stamped, and a card with nothing unread left is read, with no
// new count (Seen shows none). The same cards come back when nothing
// changed. `tab` is the tab these cards are.
export function cardsAfterRead(cards: ActivityCard[], tab: ActivityTab, read: CardsRead): ActivityCard[] {
  const readAt = timestampNow();
  let changed = false;
  const next = cards.map((card) => {
    if (!card.unread) return card;
    let items = card.items;
    if ("tab" in read) {
      if (read.tab !== tab) return card;
      items = items.map((item) => (item.readAt ? item : { ...item, readAt }));
    } else if ("threadRootId" in read) {
      if (card.kind !== ActivityCardKind.THREAD || card.threadRootId !== read.threadRootId) return card;
      items = items.map((item) => (item.readAt ? item : { ...item, readAt }));
    } else {
      if (!card.items.some((item) => !item.readAt && read.ids.includes(item.id))) return card;
      items = items.map((item) => (!item.readAt && read.ids.includes(item.id) ? { ...item, readAt } : item));
      // A thread card holds only its newest item, so an id read there
      // says nothing of the rest; the refetch says.
      if (card.kind === ActivityCardKind.THREAD) return card;
      if (items.some((item) => !item.readAt)) {
        changed = true;
        return { ...card, items, newCount: items.filter((item) => !item.readAt).length };
      }
    }
    changed = true;
    return { ...card, items, unread: false, newCount: 0, atYou: false, firstUnreadMessageId: "" };
  });
  return changed ? next : cards;
}

// A count as a badge shows it: the number, a dot, or nothing.
export type BadgeMark = number | "dot" | null;

// The Threads side's mark: its mentions and replies, or a dot when it
// has none but a thread has new replies.
export function threadsMark(counts: ActivityCounts): BadgeMark {
  if (counts.threads > 0) return counts.threads;
  return counts.threadsUnread ? "dot" : null;
}

// The Activity tab's badge: both sides' mentions and replies added up,
// or a dot when there are none but a thread has new replies.
export function activityBadge(counts: ActivityCounts): BadgeMark {
  const items = counts.forYou + counts.threads;
  if (items > 0) return items;
  return counts.threadsUnread ? "dot" : null;
}
