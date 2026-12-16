import { timestampMs } from "@bufbuild/protobuf/wkt";
import {
  type ActivityCard,
  ActivityCardKind,
  type ActivityItem,
  ActivityTab,
} from "../../gen/stoop/chat/v1/activity_pb";

// The Activity sidebar's rules that draw nothing: which section a card
// sits in, where a card or one of its items opens, which card is open,
// and where the rail's Activity link leads.

export type TabName = "for-you" | "threads";

export const tabFromSearch = (tab: string | undefined): TabName =>
  tab === "threads" ? "threads" : "for-you";

export const apiTab = (tab: TabName) =>
  tab === "threads" ? ActivityTab.THREADS : ActivityTab.FOR_YOU;

export interface Section {
  name: string;
  cards: ActivityCard[];
  // Seen shows no count.
  counted: boolean;
}

const newestFirst = (a: ActivityCard, b: ActivityCard) =>
  (b.latestAt ? timestampMs(b.latestAt) : 0) -
  (a.latestAt ? timestampMs(a.latestAt) : 0);

// One tab's cards in their sections, newest first in each, empty ones
// left out. For you: Mentions and replies, then Seen. Threads: New,
// then Seen. (Direct messages are not in Activity.)
export function sectionsOf(tab: TabName, cards: ActivityCard[]): Section[] {
  const fresh = cards.filter((c) => c.unread).sort(newestFirst);
  const seen = cards.filter((c) => !c.unread).sort(newestFirst);
  const sections: Section[] =
    tab === "threads"
      ? [{ name: "New", cards: fresh, counted: true }]
      : [{ name: "Mentions and replies", cards: fresh, counted: true }];
  sections.push({ name: "Seen", cards: seen, counted: false });
  return sections.filter((s) => s.cards.length > 0);
}

// Where something in the sidebar opens, as the router takes it. The
// Activity layout stays; the tab rides along.
export interface ActivityTarget {
  to: "/activity/s/$spaceId/c/$channelId";
  params: { spaceId: string; channelId: string };
  search: { tab?: "threads"; m?: string; t?: string };
}

function target(
  card: ActivityCard,
  tab: TabName,
  at: { m?: string; t?: string },
): ActivityTarget {
  return {
    to: "/activity/s/$spaceId/c/$channelId",
    params: { spaceId: card.spaceId, channelId: card.channelId },
    search: { ...(tab === "threads" ? { tab } : {}), ...at },
  };
}

// A card that opens by itself (a thread, a single mention). A thread
// opens its root with the thread in the side panel, at its first unread
// reply, or its newest once read. A single mention opens at it.
export function cardTarget(card: ActivityCard, tab: TabName): ActivityTarget {
  if (card.kind !== ActivityCardKind.THREAD) {
    return itemTarget(card, card.items[0], tab);
  }
  return target(card, tab, {
    t: card.threadRootId,
    ...(card.unread && card.firstUnreadMessageId
      ? { m: card.firstUnreadMessageId }
      : {}),
  });
}

// One item of a stack: the channel at that message.
export function itemTarget(
  card: ActivityCard,
  item: ActivityItem | undefined,
  tab: TabName,
): ActivityTarget {
  return target(card, tab, item?.messageId ? { m: item.messageId } : {});
}

// The items to mark read by id when one is opened: the newest of an
// unread card, a single mention or a stack's, reads the card (the
// channel's marker would pass the rest when read there). An older item
// of a stack reads nothing by id, so the stack holds still while it is
// worked through; the channel's marker reads it. Threads are read by
// their view, as before.
export function idsReadByOpening(
  card: ActivityCard,
  item: ActivityItem,
): string[] {
  if (card.kind !== ActivityCardKind.MENTIONS || !card.unread) return [];
  if (item.id !== card.items[0]?.id) return [];
  return card.items.filter((i) => !i.readAt).map((i) => i.id);
}

// What is open in the main area and the side panel, for the highlight.
export interface OpenPlace {
  channelId?: string;
  threadRootId?: string;
  // The mention last opened from the sidebar.
  messageId?: string;
}

export function isOpenCard(card: ActivityCard, open: OpenPlace): boolean {
  if (!open.channelId || card.channelId !== open.channelId) return false;
  return card.kind === ActivityCardKind.THREAD
    ? card.threadRootId === open.threadRootId
    : card.items.some((i) => i.messageId === open.messageId);
}

// Where the rail's Activity link leads: the channel or conversation open
// now, inside Activity, so opening Activity keeps it (a conversation has
// no cards, but stays open beside them); anything else opens Activity
// with an empty main area.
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

// What a tab or the rail's bell shows: the number of activities addressed
// to the reader, else a dot while a thread has plain replies unread, else
// nothing.
export function activityMark(
  count: number,
  threadsUnread: boolean,
): number | "dot" | null {
  if (count > 0) return count;
  return threadsUnread ? "dot" : null;
}
