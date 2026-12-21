import { timestampMs } from "@bufbuild/protobuf/wkt";
import {
  type ActivityCard,
  ActivityCardKind,
  type ActivityItem,
  ActivitySection,
  ActivityTab,
} from "../../gen/stoop/chat/v1/activity_pb";

// The Activity sidebar's rules that draw nothing: which section a card
// sits in, what its chip says, where a card or one of its items opens,
// which card is open, what the badges show, and where the rail's
// Activity link leads.

export type TabName = "for-you" | "threads" | "reactions";

// The tab as the address carries it: For you, the default, is left out.
export type TabSearch = Exclude<TabName, "for-you">;

export const tabFromSearch = (tab: string | undefined): TabName =>
  tab === "threads" || tab === "reactions" ? tab : "for-you";

export const tabSearch = (tab: TabName): TabSearch | undefined =>
  tab === "for-you" ? undefined : tab;

// The ListActivityCards tab a sidebar tab shows. Reactions shows none of
// its cards (reactions.ts); For you's answer still carries the dots.
export const apiTab = (tab: TabName) =>
  tab === "threads" ? ActivityTab.THREADS : ActivityTab.FOR_YOU;

export interface Section {
  name: string;
  cards: ActivityCard[];
  // The For you section its heading's button marks read.
  readable?: ActivitySection;
}

const newestFirst = (a: ActivityCard, b: ActivityCard) =>
  (b.latestAt ? timestampMs(b.latestAt) : 0) -
  (a.latestAt ? timestampMs(a.latestAt) : 0);

// One tab's cards in their sections, newest first in each, empty ones
// left out. For you: Direct messages, Mentions and replies, then Seen.
// Threads: New, then Seen.
export function sectionsOf(tab: TabName, cards: ActivityCard[]): Section[] {
  const fresh = cards.filter((c) => c.unread).sort(newestFirst);
  const seen = cards.filter((c) => !c.unread).sort(newestFirst);
  const dm = (c: ActivityCard) => c.kind === ActivityCardKind.DM;
  const sections: Section[] =
    tab === "threads"
      ? [{ name: "New", cards: fresh }]
      : [
          {
            name: "Direct messages",
            cards: fresh.filter(dm),
            readable: ActivitySection.DIRECT_MESSAGES,
          },
          {
            name: "Mentions and replies",
            cards: fresh.filter((c) => !dm(c)),
            readable: ActivitySection.MENTIONS,
          },
        ];
  sections.push({ name: "Seen", cards: seen });
  return sections.filter((s) => s.cards.length > 0);
}

// A card shows its items as a stack once it has more than one.
export const stacks = (card: ActivityCard) => card.items.length > 1;

// A card's chip: "N new" on a new conversation or thread (with an @ on a
// thread that names you), else a stack's count of items. `alert` draws it
// in the badges' red: a new conversation, a thread at you, a new stack of
// mentions. A thread in a conversation is at you for any unread item,
// because it is a conversation, so it is red with no "@", which means a
// reply names or answers you and only a space can tell (as the thread's
// line, routes/Channel/threadLine.ts).
export interface Chip {
  label: string;
  at: boolean;
  alert: boolean;
}

export function chipOf(card: ActivityCard): Chip | null {
  const counted = card.unread && card.newCount > 0;
  if (counted && card.kind === ActivityCardKind.DM) {
    return { label: `${card.newCount} new`, at: false, alert: true };
  }
  if (counted && card.kind === ActivityCardKind.THREAD) {
    return {
      label: `${card.newCount} new`,
      at: card.atYou && card.spaceId !== "",
      alert: card.atYou,
    };
  }
  if (!stacks(card)) return null;
  return {
    label: String(card.itemCount),
    at: false,
    alert: card.unread && card.kind === ActivityCardKind.MENTIONS,
  };
}

// How a card names its place: a conversation's own card by the words
// alone, as its title says who it is with; a card of something in a
// conversation (a thread there) by the conversation, named as elsewhere
// in Activity; anything else by its channel and space.
export type CardPlace = "direct-message" | "conversation" | "channel";

export function cardPlace(card: ActivityCard): CardPlace {
  if (card.kind === ActivityCardKind.DM) return "direct-message";
  return card.spaceId === "" ? "conversation" : "channel";
}

// Where something in the sidebar opens, as the router takes it. The
// Activity layout stays; the tab rides along.
export type ActivityTarget =
  | {
      to: "/activity/dm/$channelId";
      params: { channelId: string };
      search: { tab?: TabSearch; m?: string; t?: string };
    }
  | {
      to: "/activity/s/$spaceId/c/$channelId";
      params: { spaceId: string; channelId: string };
      search: { tab?: TabSearch; m?: string; t?: string };
    };

function target(
  card: ActivityCard,
  tab: TabName,
  at: { m?: string; t?: string },
): ActivityTarget {
  const search = { ...(tab === "for-you" ? {} : { tab }), ...at };
  // A card with no space is in a direct message: the conversation's own
  // card, or a thread's there.
  return card.spaceId === ""
    ? {
        to: "/activity/dm/$channelId",
        params: { channelId: card.channelId },
        search,
      }
    : {
        to: "/activity/s/$spaceId/c/$channelId",
        params: { spaceId: card.spaceId, channelId: card.channelId },
        search,
      };
}

// Where a card's place opens: a conversation at its first unread message
// (the timeline's own landing), a channel likewise, a thread, in a space
// or a conversation, at its root with the thread in the side panel at
// its first unread reply, or its newest once read.
export function placeTarget(card: ActivityCard, tab: TabName): ActivityTarget {
  if (card.kind !== ActivityCardKind.THREAD) return target(card, tab, {});
  return target(card, tab, {
    t: card.threadRootId,
    ...(card.unread && card.firstUnreadMessageId
      ? { m: card.firstUnreadMessageId }
      : {}),
  });
}

// A card of one item: a single mention opens at it; a conversation or a
// thread opens its place.
export function cardTarget(card: ActivityCard, tab: TabName): ActivityTarget {
  return card.kind === ActivityCardKind.MENTIONS
    ? itemTarget(card, card.items[0], tab)
    : placeTarget(card, tab);
}

// One item of a stack: its message, in its thread when it is a reply in
// one.
export function itemTarget(
  card: ActivityCard,
  item: ActivityItem | undefined,
  tab: TabName,
): ActivityTarget {
  if (!item?.messageId) return target(card, tab, {});
  return target(card, tab, {
    ...(item.threadRootId ? { t: item.threadRootId } : {}),
    m: item.messageId,
  });
}

// The cards to mark read when something on one is opened (by key: a
// card carries only five of its items). A new conversation or mention
// card is read whole when it is opened, from its newest item, or (a
// conversation) from the link to its place; the channel's marker would
// pass the rest when read there. An older item of a stack reads nothing
// here, so the stack holds still while it is worked through; the
// channel's marker reads it. A thread is read by its view, as before.
export function cardsReadByOpening(
  card: ActivityCard,
  opened: ActivityItem | "place",
): string[] {
  if (!card.unread || card.kind === ActivityCardKind.THREAD) return [];
  if (opened === "place") {
    return card.kind === ActivityCardKind.DM ? [card.key] : [];
  }
  return opened.id === card.items[0]?.id ? [card.key] : [];
}

// The bound a read of these cards sends (MarkActivityRead
// up_to_item_id): the newest item they hold on screen, so one that
// arrived after they were drawn stays unread. Only new cards carry unread
// items; "" when they hold none, and there is nothing to read.
export function newestUnreadItemId(cards: ActivityCard[]): string {
  let newest = "";
  for (const card of cards) {
    if (!card.unread) continue;
    for (const item of card.items) if (item.id > newest) newest = item.id;
  }
  return newest;
}

// A stack's identity across a read: a mention card's key names whether
// it is new, and the card moving to Seen must not fold the stack open in
// front of the reader.
export const stackId = (card: ActivityCard) =>
  card.key.replace(/:(unread|read)$/, "");

// What is open in the main area and the side panel, for the highlight.
export interface OpenPlace {
  channelId?: string;
  threadRootId?: string;
  // The mention last opened from the sidebar.
  messageId?: string;
}

export function isOpenCard(card: ActivityCard, open: OpenPlace): boolean {
  if (!open.channelId || card.channelId !== open.channelId) return false;
  switch (card.kind) {
    case ActivityCardKind.DM:
      return true;
    case ActivityCardKind.THREAD:
      return card.threadRootId === open.threadRootId;
    default:
      return card.items.some((i) => i.messageId === open.messageId);
  }
}

// Where the rail's Activity link leads: the channel or conversation open
// now, inside Activity, so opening Activity keeps it; anything else
// opens Activity with an empty main area.
export type RailActivityTarget =
  | { to: "/activity" }
  | { to: "/activity/dm/$channelId"; params: { channelId: string } }
  | {
      to: "/activity/s/$spaceId/c/$channelId";
      params: { spaceId: string; channelId: string };
    };

export function railActivityTarget(pathname: string): RailActivityTarget {
  const seg = pathname.split("/").filter((s) => s !== "");
  const rest = seg[0] === "activity" ? seg.slice(1) : seg;
  if (rest.length === 4 && rest[0] === "s" && rest[2] === "c") {
    return {
      to: "/activity/s/$spaceId/c/$channelId",
      params: { spaceId: rest[1], channelId: rest[3] },
    };
  }
  if (rest.length === 2 && rest[0] === "dm") {
    return { to: "/activity/dm/$channelId", params: { channelId: rest[1] } };
  }
  return { to: "/activity" };
}

// What a tab or the rail's bell shows: a red dot when something is
// addressed to the reader, else a white one while a thread is unread,
// else nothing.
export type ActivityMark = "alert" | "unread" | null;

export function activityMark(alert: boolean, unread: boolean): ActivityMark {
  if (alert) return "alert";
  return unread ? "unread" : null;
}
