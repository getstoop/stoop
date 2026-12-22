import type { Message } from "../../../gen/stoop/chat/v1/message_pb";

// Where the view stands against the window's edges, and how the window's
// newest message changed: the pure halves of the list's scrolling rules.

export interface Edges {
  older: boolean;
  newer: boolean;
}

// Whether the rows on screen are within `lead` rows of either end of the
// window, so the next page is asked for before the reader reaches it.
// `range` is the virtualiser's visible range over all `count` items.
export function edgesReached(
  range: { startIndex: number; endIndex: number } | null,
  count: number,
  lead: number,
): Edges {
  if (!range || count === 0) return { older: false, newer: false };
  return {
    older: range.startIndex <= lead,
    newer: range.endIndex >= count - 1 - lead,
  };
}

// Where the view was pinned before a page was asked for: the message at
// the edge being extended, and where its top sat on screen.
export interface Anchor {
  edge: "older" | "newer";
  id: string;
  top: number;
}

// Whether the page the anchor was taken for has landed: the window's
// message at that edge is no longer the anchored one. A change elsewhere
// (an arrival at the other end, an edit, a deletion) leaves it pending.
export function anchorMoved(anchor: Anchor, messages: Message[]): boolean {
  const atEdge =
    anchor.edge === "older" ? messages[0] : messages[messages.length - 1];
  return atEdge?.id !== anchor.id;
}

// The window as the list last drew it: its newest message, and whether it
// was live (held the newest there is).
export interface Seen {
  newestId: string;
  live: boolean;
  generation: number;
}

// The messages that arrived at the window's end since `seen`, one by an
// event or several by a reconnect's catch-up. Only a window that was live
// and is still the same one has any: one that stopped short grows at its
// end by pages, and a replaced one (another generation) is a jump's.
export function arrivedSince(
  seen: Seen,
  generation: number,
  messages: Message[],
): Message[] {
  if (!seen.live || seen.generation !== generation) return [];
  return messages.filter((message) => message.id > seen.newestId);
}

// Whether the list's first rows land on its "New messages" line: once per
// opening. A list mounted later in the same opening goes to the bottom
// instead, unless the window stops short of the newest message: its bottom
// is nowhere in particular then, so it lands on the line again.
export function landsOnNewLine(at: {
  live: boolean;
  landedBefore: boolean;
}): boolean {
  return !at.landedBefore || !at.live;
}
