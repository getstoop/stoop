import { timestampMs } from "@bufbuild/protobuf/wkt";
import { type PreviewPart, splitPreview } from "@stoop/core/activityPreview";
import {
  type ActivityCard,
  ActivityCardKind,
  type ActivityItem,
  ActivityKind,
  ActivityTab,
} from "@stoop/gen/stoop/chat/v1/activity_pb";

// The Activity tab's rules that draw nothing: the list's rows, in their
// sections, with any stack that is open laid out beneath its card; where
// a card or one of a stack's lines opens; what opening one reads; and
// what a swipe reads.

export type Row =
  | { kind: "head"; key: string; title: string; count?: number }
  // No new cards: "You're all caught up!", above Seen if it has any.
  | { kind: "caughtUp"; key: string }
  // A card: a thread, a single mention, or a stack's head.
  | { kind: "card"; key: string; card: ActivityCard; stack: boolean; expanded: boolean }
  // One line of an open stack.
  | { kind: "item"; key: string; card: ActivityCard; item: ActivityItem };

const newestFirst = (a: ActivityCard, b: ActivityCard) =>
  (b.latestAt ? timestampMs(b.latestAt) : 0) - (a.latestAt ? timestampMs(a.latestAt) : 0);

// Two or more mentions and replies from one person in one channel.
export const isStack = (card: ActivityCard) =>
  card.kind === ActivityCardKind.MENTIONS && card.items.length > 1;

// One tab's rows: its new cards (For you: Mentions and replies; Threads:
// New) under a heading with their count, or the caught-up line when it
// has none; then Seen, newest first in each, an empty Seen left out; a stack whose key is in `expanded`
// has its lines after it, newest first.
export function rowsOf(tab: ActivityTab, cards: ActivityCard[], expanded: ReadonlySet<string>): Row[] {
  const fresh = cards.filter((c) => c.unread).sort(newestFirst);
  const earlier = cards.filter((c) => !c.unread).sort(newestFirst);
  const rows: Row[] = [];
  const section = (title: string, list: ActivityCard[], counted: boolean) => {
    if (list.length === 0) return;
    rows.push({ kind: "head", key: `head:${title}`, title, ...(counted ? { count: list.length } : {}) });
    for (const card of list) {
      const stack = isStack(card);
      const open = stack && expanded.has(card.key);
      rows.push({ kind: "card", key: card.key, card, stack, expanded: open });
      if (open) {
        for (const item of card.items) rows.push({ kind: "item", key: `${card.key}:${item.id}`, card, item });
      }
    }
  };
  if (fresh.length === 0) rows.push({ kind: "caughtUp", key: "caught-up" });
  section(tab === ActivityTab.THREADS ? "New" : "Mentions and replies", fresh, true);
  section("Seen", earlier, false);
  return rows;
}

// Where a card or a line opens: a channel at a message, or a thread.
export type Target =
  | { kind: "channel"; spaceId: string; channelId: string; messageId: string }
  | { kind: "thread"; spaceId: string; channelId: string; rootId: string; messageId: string };

// A card that opens by itself: a thread at its first unread reply, or
// its newest once read; a single mention at its message.
export function cardTarget(card: ActivityCard): Target {
  if (card.kind === ActivityCardKind.THREAD) {
    return {
      kind: "thread",
      spaceId: card.spaceId,
      channelId: card.channelId,
      rootId: card.threadRootId,
      messageId: (card.unread && card.firstUnreadMessageId) || (card.items[0]?.messageId ?? ""),
    };
  }
  return itemTarget(card, card.items[0]);
}

// One line of a stack: the channel at that message.
export function itemTarget(card: ActivityCard, item: ActivityItem | undefined): Target {
  return { kind: "channel", spaceId: card.spaceId, channelId: card.channelId, messageId: item?.messageId ?? "" };
}

// The items read by id as one is opened: an unread mention alone, or the
// whole stack when it is the newest (the channel's marker would pass the
// rest when read there). A thread is read by its own screen.
export function idsReadByOpening(card: ActivityCard, item: ActivityItem | undefined): string[] {
  if (!item || card.kind !== ActivityCardKind.MENTIONS || !card.unread) return [];
  if (item.id === card.items[0]?.id) return unreadIds(card);
  return item.readAt ? [] : [item.id];
}

const unreadIds = (card: ActivityCard) => card.items.filter((i) => !i.readAt).map((i) => i.id);

// What a swipe on a new card reads: a mention card's unread items by id,
// a thread by its read marker. Nothing for a card under Seen.
export type SwipeRead = { ids: string[] } | { threadRootId: string } | null;

export function swipeRead(card: ActivityCard): SwipeRead {
  if (!card.unread) return null;
  if (card.kind === ActivityCardKind.THREAD) return { threadRootId: card.threadRootId };
  const ids = unreadIds(card);
  return ids.length > 0 ? { ids } : null;
}

// An item's words: its tag when it named everyone ("@channel",
// "@here", or ""), then the preview split so the reader's handle is lit.
// The tag stands for the @channel or @here in the words, so that one is
// not drawn twice.
export function itemWords(item: ActivityItem, handle: string): { tag: string; parts: PreviewPart[] } {
  const tag = item.mentionsEntireChannel ? "@channel" : item.mentionsHere ? "@here" : "";
  const parts = splitPreview(item.preview, handle);
  const tagged = tag ? parts.findIndex((part) => part.mention && part.text.toLowerCase() === tag) : -1;
  if (tagged >= 0) {
    parts.splice(tagged, 1);
    const next = parts[tagged];
    if (tagged === 0 && next) parts[0] = { ...next, text: next.text.trimStart() };
  }
  return { tag, parts };
}

// What a card or a stack's line is, said first to a screen reader: a
// thread card "Thread reply", a reply "Reply", anything else "Mention".
export function kindWord(card: ActivityCard, item?: ActivityItem): string {
  if (!item && card.kind === ActivityCardKind.THREAD) return "Thread reply";
  return (item ?? card.items[0])?.kind === ActivityKind.REPLY ? "Reply" : "Mention";
}

// A card's chip as a screen reader hears it: a new thread's "N new"
// (with its @), a new stack's count as "N new" (all its items are
// unread), a read stack's bare count; nothing on other cards.
export function chipWords(card: ActivityCard, stack: boolean): string {
  const thread = card.kind === ActivityCardKind.THREAD;
  if (thread) return card.unread && card.newCount > 0 ? `${card.atYou ? "@ · " : ""}${card.newCount} new` : "";
  if (!stack) return "";
  return card.unread ? `${card.itemCount} new` : `${card.itemCount}`;
}
