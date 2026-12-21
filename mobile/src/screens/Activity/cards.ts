import { timestampMs } from "@bufbuild/protobuf/wkt";
import { type PreviewPart, splitPreview } from "@stoop/core/activityPreview";
import {
  type ActivityCard,
  ActivityCardKind,
  type ActivityItem,
  ActivityKind,
  ActivitySection,
  ActivityTab,
} from "@stoop/gen/stoop/chat/v1/activity_pb";

// The Activity tab's rules that draw nothing: the list's rows, in their
// sections, with any stack that is open laid out beneath its card; what
// a card's chip says; where a card, one of a stack's lines or a stack's
// link opens; what opening one reads; and what a swipe reads.

export type Row =
  // A section's heading; a section of For you can be read by its button.
  | { kind: "head"; key: string; title: string; section?: ActivitySection }
  // No new cards: "You're all caught up!", above Seen if it has any.
  | { kind: "caughtUp"; key: string }
  // A card: one of a single item, or a stack's head.
  | { kind: "card"; key: string; card: ActivityCard; stack: boolean; expanded: boolean }
  // One line of an open stack.
  | { kind: "item"; key: string; card: ActivityCard; item: ActivityItem }
  // The link under an open stack's lines, to its place.
  | { kind: "goTo"; key: string; card: ActivityCard };

const newestFirst = (a: ActivityCard, b: ActivityCard) =>
  (b.latestAt ? timestampMs(b.latestAt) : 0) - (a.latestAt ? timestampMs(a.latestAt) : 0);

// What an open stack is remembered by, as web's: its card's key less the
// read state a mention card's key ends in, so a stack read while open
// (by a swipe, Mark all read or a refetch) stays open.
export const stackId = (card: ActivityCard) => card.key.replace(/:(unread|read)$/, "");

// Any card with more than one item: a conversation, a thread, or one
// person's mentions and replies in a channel.
export const isStack = (card: ActivityCard) => card.items.length > 1;

// One tab's rows: its new cards (For you: Direct messages, then Mentions
// and replies; Threads: New) under their headings, or the caught-up line
// when it has none; then Seen, newest first in each, an empty section
// left out. A stack whose stackId is in `expanded` has its lines after it,
// newest first (at most the five the server sends), then its link.
export function rowsOf(tab: ActivityTab, cards: ActivityCard[], expanded: ReadonlySet<string>): Row[] {
  const fresh = cards.filter((c) => c.unread).sort(newestFirst);
  const seen = cards.filter((c) => !c.unread).sort(newestFirst);
  const rows: Row[] = [];
  const section = (title: string, list: ActivityCard[], readable?: ActivitySection) => {
    if (list.length === 0) return;
    rows.push({ kind: "head", key: `head:${title}`, title, ...(readable ? { section: readable } : {}) });
    for (const card of list) {
      const stack = isStack(card);
      const open = stack && expanded.has(stackId(card));
      rows.push({ kind: "card", key: card.key, card, stack, expanded: open });
      if (open) {
        for (const item of card.items) rows.push({ kind: "item", key: `${card.key}:${item.id}`, card, item });
        rows.push({ kind: "goTo", key: `${card.key}:go`, card });
      }
    }
  };
  if (fresh.length === 0) rows.push({ kind: "caughtUp", key: "caught-up" });
  if (tab === ActivityTab.THREADS) section("New", fresh);
  else {
    const dm = (c: ActivityCard) => c.kind === ActivityCardKind.DM;
    section("Direct messages", fresh.filter(dm), ActivitySection.DIRECT_MESSAGES);
    section("Mentions and replies", fresh.filter((c) => !dm(c)), ActivitySection.MENTIONS);
  }
  section("Seen", seen);
  return rows;
}

// A card's chip, as web's: "N new" on a new conversation or thread (with
// an @ on a space's thread that names you), else a stack's count of
// items. `alert` draws it in the badges' red: a new conversation, a
// thread at you, a new stack of mentions. A conversation's thread (no
// space) is at you for any unread item, so it is red with no @: nobody
// need have been named.
export type Chip = { label: string; at: boolean; alert: boolean };

export function chipOf(card: ActivityCard): Chip | null {
  const counted = card.unread && card.newCount > 0;
  if (counted && card.kind === ActivityCardKind.DM) return { label: `${card.newCount} new`, at: false, alert: true };
  if (counted && card.kind === ActivityCardKind.THREAD) {
    return { label: `${card.newCount} new`, at: card.atYou && !!card.spaceId, alert: card.atYou };
  }
  if (!isStack(card)) return null;
  return { label: String(card.itemCount), at: false, alert: card.unread && card.kind === ActivityCardKind.MENTIONS };
}

// A card's place, as its second line says it: "Direct message" for a
// conversation's card and for a thread's in a conversation (no space),
// else "#channel · Space", "…" for a name not yet known.
export function placeOf(card: ActivityCard, channelName?: string, spaceName?: string): string {
  if (card.kind === ActivityCardKind.DM || !card.spaceId) return "Direct message";
  return `${channelName ? `#${channelName}` : "…"}${spaceName ? ` · ${spaceName}` : ""}`;
}

// The link under an open stack.
export function goToLabel(card: ActivityCard): string {
  switch (card.kind) {
    case ActivityCardKind.DM:
      return "Go to direct message";
    case ActivityCardKind.THREAD:
      return "Go to thread";
    default:
      return "Go to channel";
  }
}

// Where a card, a line or a link opens: a channel (a conversation has no
// space) at a message, or at its own landing with none; or a thread.
export type Target =
  | { kind: "channel"; spaceId: string; channelId: string; messageId: string }
  | { kind: "thread"; spaceId: string; channelId: string; rootId: string; messageId: string };

// A card's place: a conversation or a channel at its own landing (its
// first unread), a thread at its first unread reply, or its newest once
// read. A thread in a conversation has no space, and opens on the
// conversation's thread screen (Channel/routes threadRoute).
export function placeTarget(card: ActivityCard): Target {
  if (card.kind === ActivityCardKind.THREAD) {
    return {
      kind: "thread",
      spaceId: card.spaceId,
      channelId: card.channelId,
      rootId: card.threadRootId,
      messageId: (card.unread && card.firstUnreadMessageId) || (card.items[0]?.messageId ?? ""),
    };
  }
  return { kind: "channel", spaceId: card.spaceId, channelId: card.channelId, messageId: "" };
}

// A card of one item: a mention opens at it; a conversation or a thread
// opens its place.
export function cardTarget(card: ActivityCard): Target {
  return card.kind === ActivityCardKind.MENTIONS ? itemTarget(card, card.items[0]) : placeTarget(card);
}

// One line of a stack: its message, in its thread when it is a reply in
// one.
export function itemTarget(card: ActivityCard, item: ActivityItem | undefined): Target {
  if (!item?.messageId) return placeTarget(card);
  const { spaceId, channelId } = card;
  return item.threadRootId
    ? { kind: "thread", spaceId, channelId, rootId: item.threadRootId, messageId: item.messageId }
    : { kind: "channel", spaceId, channelId, messageId: item.messageId };
}

// The newest activity item the cards hold, what a read of a tab, a
// section or a card goes no further than: item ids are UUIDv7, so the
// newest sorts last. "" when they hold none.
export function newestItemId(cards: ActivityCard[]): string {
  let newest = "";
  for (const card of cards) for (const item of card.items) if (item.id > newest) newest = item.id;
  return newest;
}

// The newest message among a card's items, what a swipe reads a
// conversation or a thread up to. By the message's id, not the item's:
// an item is written after its message is saved, so two sent at once can
// have items in the other order. "" when it holds none.
function newestMessageId(card: ActivityCard): string {
  let newest = "";
  for (const item of card.items) if (item.messageId > newest) newest = item.messageId;
  return newest;
}

// The card read as one is opened, as web's: the newest of an unread
// mention card, a single mention or a stack's, reads the whole card by
// its key (the channel's marker would pass the rest when read there), up
// to the newest item it held. An older line of a stack reads nothing, so
// the stack holds still while it is worked through. Conversations and
// threads are read by their own screens.
export function cardReadByOpening(
  card: ActivityCard,
  item: ActivityItem | undefined,
): { cardKeys: string[]; upToItemId: string } | null {
  if (!item || card.kind !== ActivityCardKind.MENTIONS || !card.unread) return null;
  return item.id === card.items[0]?.id ? { cardKeys: [card.key], upToItemId: newestItemId([card]) } : null;
}

// What a swipe on a new card reads, the place as far as the card showed
// it: a conversation by its read marker up to the newest message among
// its items, all of them about its timeline (a mention or a reply in one
// of its threads is on that thread's card), so its Messages count drops
// by its timeline's items and its threads' stay; a thread, a
// conversation's too, by its own marker up to its newest reply among
// them, a mention card by its key, however many
// items it holds, up to the newest it held. Nothing for a card under
// Seen, or one that holds nothing.
export type SwipeRead =
  | { channelId: string; messageId: string }
  | { threadRootId: string; replyId: string }
  | { cardKeys: string[]; upToItemId: string }
  | null;

export function swipeRead(card: ActivityCard): SwipeRead {
  if (!card.unread) return null;
  if (card.kind === ActivityCardKind.DM || card.kind === ActivityCardKind.THREAD) {
    const newest = newestMessageId(card);
    if (!newest) return null;
    return card.kind === ActivityCardKind.DM
      ? { channelId: card.channelId, messageId: newest }
      : { threadRootId: card.threadRootId, replyId: newest };
  }
  const upToItemId = newestItemId([card]);
  return upToItemId ? { cardKeys: [card.key], upToItemId } : null;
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
// thread card "Thread reply", a reply "Reply", a mention "Mention"; a
// conversation's card and its messages say nothing more than their
// words.
export function kindWord(card: ActivityCard, item?: ActivityItem): string {
  if (!item && card.kind === ActivityCardKind.THREAD) return "Thread reply";
  const kind = (item ?? card.items[0])?.kind;
  if (kind === ActivityKind.REPLY) return "Reply";
  if (kind === ActivityKind.MENTION) return "Mention";
  return card.kind === ActivityCardKind.THREAD ? "Thread reply" : "";
}

// A card's chip as a screen reader hears it: its words, a new stack's
// bare count as "N new" (all its items are unread).
export function chipWords(card: ActivityCard): string {
  const chip = chipOf(card);
  if (!chip) return "";
  const label = /^\d+$/.test(chip.label) && card.unread ? `${chip.label} new` : chip.label;
  return chip.at ? `@ · ${label}` : label;
}
