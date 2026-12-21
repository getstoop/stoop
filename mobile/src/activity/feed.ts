import { timestampNow } from "@bufbuild/protobuf/wkt";
import {
  type ActivityCard,
  ActivityCardKind,
  ActivitySection,
  ActivityTab,
} from "@stoop/gen/stoop/chat/v1/activity_pb";
import type { ServerEvent } from "@stoop/gen/stoop/realtime/v1/realtime_pb";
import type { ActivityFlags, ActivityRead, Reader } from "../api/activity";

// The store's rules (ActivityProvider) that draw nothing: which events
// ask for the cards again, and what a read the server took does to the
// cards held until that refetch lands. Nothing else is merged on the
// phone: every change is a refetch of the open tab and the badges.

// One server's Activity as the store holds it (ActivityProvider).
export type Feed =
  | { state: "loading" }
  | {
      state: "ready";
      token: string;
      reader: Reader;
      // Each tab's cards as last loaded; a tab not yet loaded has none.
      cards: Partial<Record<ActivityTab, ActivityCard[]>>;
      flags: ActivityFlags;
      // A tab whose first load failed, so it has no cards to show.
      failed?: ActivityTab;
      // The tab whose cards came from a load that landed since it was
      // shown and since the app last came back from the background;
      // none while that load is still out.
      current?: ActivityTab;
    }
  // Only the server saying the session is over counts as signed out; it
  // stays so until this server's stack mounts again.
  | { state: "ended" }
  // Never loaded; a later load that fails keeps what was held.
  | { state: "failed" };

// Whether the tab's current list is on screen: what Mark all read and
// the sections' read buttons wait for, so they never read from an old
// copy shown while the tab loads again, nor from a spinner or a notice.
export function showsCurrentList(feed: Feed, tab: ActivityTab): boolean {
  return feed.state === "ready" && feed.current === tab && !!feed.cards[tab];
}

// Events come in bursts (a live conversation, a reconnect), so the
// refetch they ask for waits until they stop.
export const ACTIVITY_REFETCH_MS = 300;

// Whether an event may have changed the cards or the counts: an item
// arrived; a read marker moved, on this phone or another device, which
// reads the activity it passed (the reader's own post from the app moves
// theirs, and says so first); a message, channel or space went, taking its items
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
    // A read on another of the reader's devices or tabs (its flags are
    // taken at once: activityReadFlags).
    case "activityRead":
      return true;
    case "memberRoleChanged":
    case "memberRemoved":
      return readerId !== undefined && payload.value.userId === readerId;
    default:
      return false;
  }
}

// What a read reads: items by id, whole cards by key, one tab's (Mark
// all read) or one section of For you's (its heading's button), a thread
// by its marker, a conversation's too, or a conversation by its
// channel's marker.
export type CardsRead =
  | { ids: string[] }
  | { cardKeys: string[] }
  | { tab: ActivityTab; section?: ActivitySection }
  | { threadRootId: string }
  | { channelId: string };

// Whether Mark all read on a tab, or a section of For you, takes a card.
function readsCard(card: ActivityCard, tab: ActivityTab, read: { tab: ActivityTab; section?: ActivitySection }) {
  if (read.tab !== tab) return false;
  if (read.tab !== ActivityTab.FOR_YOU || !read.section) return true;
  return read.section === ActivitySection.DIRECT_MESSAGES
    ? card.kind === ActivityCardKind.DM
    : card.kind === ActivityCardKind.MENTIONS;
}

// One tab's cards after a read the server took, so what was read leaves
// New at once, whether or not the refetch that follows lands: the items
// read are stamped, and a card with nothing unread left is read, with no
// new count (Seen shows none). A card holds at most five items, so one
// read by id keeps whatever its count says is still unread. The same
// cards come back when nothing changed. `tab` is the tab these cards are.
export function cardsAfterRead(cards: ActivityCard[], tab: ActivityTab, read: CardsRead): ActivityCard[] {
  const readAt = timestampNow();
  let changed = false;
  const next = cards.map((card) => {
    if (!card.unread) return card;
    let items = card.items;
    if ("tab" in read) {
      if (!readsCard(card, tab, read)) return card;
      items = items.map((item) => (item.readAt ? item : { ...item, readAt }));
    } else if ("cardKeys" in read) {
      if (!read.cardKeys.includes(card.key)) return card;
      items = items.map((item) => (item.readAt ? item : { ...item, readAt }));
    } else if ("threadRootId" in read) {
      if (card.kind !== ActivityCardKind.THREAD || card.threadRootId !== read.threadRootId) return card;
      items = items.map((item) => (item.readAt ? item : { ...item, readAt }));
    } else if ("channelId" in read) {
      // A conversation's marker reads its card, whose items are all about
      // its timeline. Its threads' cards are their own: the marker reads
      // only their items about replies also sent to the timeline, which
      // the refetch says.
      if (card.kind !== ActivityCardKind.DM || card.channelId !== read.channelId) return card;
      items = items.map((item) => (item.readAt ? item : { ...item, readAt }));
    } else {
      const hit = card.items.filter((item) => !item.readAt && read.ids.includes(item.id)).length;
      if (hit === 0) return card;
      items = items.map((item) => (!item.readAt && read.ids.includes(item.id) ? { ...item, readAt } : item));
      // A thread is read by its marker; an id read there says nothing of
      // the rest, and the refetch says.
      if (card.kind === ActivityCardKind.THREAD) return card;
      const left = card.newCount - hit;
      if (left > 0) {
        changed = true;
        return { ...card, items, newCount: left };
      }
    }
    changed = true;
    return { ...card, items, unread: false, newCount: 0, atYou: false, firstUnreadMessageId: "" };
  });
  return changed ? next : cards;
}

// What a badge shows: a red dot (or the system's red badge) for an
// alert, a neutral dot for a thread's new replies, or nothing.
export type BadgeMark = "alert" | "unread" | null;

const markOf = (alert: boolean, unread: boolean): BadgeMark => (alert ? "alert" : unread ? "unread" : null);

// For you's side of the switch: anything new there is an alert.
export const forYouMark = (flags: ActivityFlags): BadgeMark => markOf(flags.forYouAlert, false);

// The Threads side: a mention of or reply to the reader in a thread is
// an alert; other new replies are unread.
export const threadsMark = (flags: ActivityFlags): BadgeMark => markOf(flags.threadsAlert, flags.threadsUnread);

// The Activity tab: either side's alert, else a thread's new replies.
export const activityBadge = (flags: ActivityFlags): BadgeMark =>
  markOf(flags.forYouAlert || flags.threadsAlert, flags.threadsUnread);

// What the badges show after a read elsewhere (ActivityRead), or null for
// any other event.
export function activityReadFlags(event: ServerEvent): ActivityFlags | null {
  if (event.payload.case !== "activityRead") return null;
  const { forYouAlert, threadsAlert, threadsUnread } = event.payload.value;
  return { forYouAlert, threadsAlert, threadsUnread };
}

// Which notifications a read the server took clears: for items or whole
// cards, the ids it says it read (every unread item of a card, not only
// the five the card holds); for a tab or a section, its notifications
// no newer than the item the read stopped at.
export function notificationsRead(
  what: ActivityRead,
  readIds: string[],
): { itemIds: string[] } | { activityTab: ActivityTab; section?: ActivitySection; upToItemId: string } {
  return "tab" in what
    ? { activityTab: what.tab, section: what.section, upToItemId: what.upToItemId }
    : { itemIds: readIds };
}

// What a screen reader hears for something marked with a dot: its name,
// and "Unread messages" while the dot shows (red or neutral), as web's
// rail says it.
export const markLabel = (name: string, mark: BadgeMark): string => (mark ? `${name}, Unread messages` : name);
