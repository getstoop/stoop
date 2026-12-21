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

// How the window's newest message changed since `seen`: "first" when no
// window was seen before, "arrival" when messages were added after it at
// the end (one, or several a catch-up brings at once), "same" when the
// newest is as it was (a page prepended, an edit), "replaced" when the
// window was swapped or pruned under it. Only the first two may move the
// view.
export function newestChange(
  seen: string | undefined,
  messages: Message[],
): "first" | "arrival" | "same" | "replaced" {
  if (seen === undefined) return "first";
  const newest = messages[messages.length - 1]?.id;
  if (newest === seen) return "same";
  return arrived(seen, messages).length > 0 ? "arrival" : "replaced";
}

// The messages after `seen` at the window's end, oldest first; none when
// the window no longer holds it.
export function arrived(seen: string, messages: Message[]): Message[] {
  const at = messages.findIndex((message) => message.id === seen);
  return at < 0 ? [] : messages.slice(at + 1);
}
