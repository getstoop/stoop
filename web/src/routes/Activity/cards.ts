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
  // Earlier shows no count.
  counted: boolean;
}

const newestFirst = (a: ActivityCard, b: ActivityCard) =>
  (b.latestAt ? timestampMs(b.latestAt) : 0) -
  (a.latestAt ? timestampMs(a.latestAt) : 0);

// One tab's cards in their sections, newest first in each, empty ones
// left out. For you: Direct messages and Mentions and replies hold what
// is new, Earlier the rest. Threads: New, then Earlier.
export function sectionsOf(tab: TabName, cards: ActivityCard[]): Section[] {
  const fresh = cards.filter((c) => c.unread).sort(newestFirst);
  const earlier = cards.filter((c) => !c.unread).sort(newestFirst);
  const sections: Section[] =
    tab === "threads"
      ? [{ name: "New", cards: fresh, counted: true }]
      : [
          {
            name: "Direct messages",
            cards: fresh.filter((c) => c.kind === ActivityCardKind.DM),
            counted: true,
          },
          {
            name: "Mentions and replies",
            cards: fresh.filter((c) => c.kind !== ActivityCardKind.DM),
            counted: true,
          },
        ];
  sections.push({ name: "Earlier", cards: earlier, counted: false });
  return sections.filter((s) => s.cards.length > 0);
}

// Where something in the sidebar opens, as the router takes it. The
// Activity layout stays; the tab rides along.
export type ActivityTarget =
  | {
      to: "/activity/dm/$channelId";
      params: { channelId: string };
      search: { tab?: "threads"; m?: string; t?: string };
    }
  | {
      to: "/activity/s/$spaceId/c/$channelId";
      params: { spaceId: string; channelId: string };
      search: { tab?: "threads"; m?: string; t?: string };
    };

function target(
  spaceId: string,
  channelId: string,
  tab: TabName,
  at: { m?: string; t?: string },
): ActivityTarget {
  const search = { ...(tab === "threads" ? { tab } : {}), ...at };
  return spaceId
    ? {
        to: "/activity/s/$spaceId/c/$channelId",
        params: { spaceId, channelId },
        search,
      }
    : { to: "/activity/dm/$channelId", params: { channelId }, search };
}

// A card that opens by itself (a DM, a thread, a single mention). A DM
// opens plain: the conversation lands on its first unread message, or
// the newest once read. A thread opens its root with the thread in the
// side panel; a card with one new reply lands the panel on it, which is
// the only unread reply the card names. A single mention opens at it.
export function cardTarget(card: ActivityCard, tab: TabName): ActivityTarget {
  const newest = card.items[0];
  switch (card.kind) {
    case ActivityCardKind.DM:
      return target("", card.channelId, tab, {});
    case ActivityCardKind.THREAD:
      return target(card.spaceId, card.channelId, tab, {
        t: card.threadRootId,
        ...(card.unread && card.newCount === 1 && newest
          ? { m: newest.messageId }
          : {}),
      });
    default:
      return itemTarget(card, newest, tab);
  }
}

// One item of a stack: the channel at that message.
export function itemTarget(
  card: ActivityCard,
  item: ActivityItem | undefined,
  tab: TabName,
): ActivityTarget {
  return target(
    card.spaceId,
    card.channelId,
    tab,
    item?.messageId ? { m: item.messageId } : {},
  );
}

// The items to mark read by id when one is opened: an unread mention
// alone, or the whole stack when it is the newest (the channel's marker
// would pass the rest when read there). DMs and threads are read by
// their views, as before.
export function idsReadByOpening(
  card: ActivityCard,
  item: ActivityItem,
): string[] {
  if (card.kind !== ActivityCardKind.MENTIONS || !card.unread) return [];
  if (item.id === card.items[0]?.id) {
    return card.items.filter((i) => !i.readAt).map((i) => i.id);
  }
  return item.readAt ? [] : [item.id];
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
