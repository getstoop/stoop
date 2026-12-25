// The link followed to the channel on the page, as the address had it. The
// side panel takes a thread link's ?t= and ?m= out of the address before the
// first page may have landed, so it is held for as long as the page shows
// the channel; coming back later is opening it with no link.
export interface FollowedLink {
  channelId: string;
  // The message the address names now, if any.
  inAddress: string | undefined;
  // Where the timeline lands. `visit` counts the links followed, so the
  // same message linked twice lands twice. `quiet` for ?at=, a place kept
  // rather than a link followed: no flash.
  jump: { id: string; visit: number; quiet: boolean } | null;
  // The visit of a link to a message in the channel's own timeline (?m=
  // without a thread), 0 for none: each one asks for the timeline to be
  // shown.
  reveal: number;
  // The channel was opened only to stand beside a thread, and the reader
  // has not turned to it since: it is not being read (beingRead.ts).
  backdrop: boolean;
}

// Numbered for the app's life, so each link is its own.
let links = 0;

// The link now, given the address; `before` itself when nothing changed. A
// thread's link lands the channel it opens on the thread's root. One
// followed with the channel already on the page is the side panel's alone:
// the timeline stays where it is, and is read or not as it was.
export function followedLinkFrom(
  before: FollowedLink | null,
  now: { channelId: string; m?: string; t?: string; at?: string },
): FollowedLink {
  const { channelId, m: messageId, t: rootId, at: placeId } = now;
  const linked = rootId ?? messageId ?? placeId;
  const opening = before?.channelId !== channelId;
  if (!opening && before.inAddress === linked) return before;
  if (!opening && (rootId || !linked)) return { ...before, inAddress: linked };
  const visit = linked ? ++links : 0;
  return {
    channelId,
    inAddress: linked,
    jump: linked ? { id: linked, visit, quiet: !rootId && !messageId } : null,
    reveal: !rootId && messageId ? visit : 0,
    backdrop: !!rootId,
  };
}
