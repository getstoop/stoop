import type { Message, ThreadSummary } from "../gen/stoop/chat/v1/message_pb";
import type { ThreadOverlay } from "./channelLog";

// The reader's own half of a thread summary as replies arrive. The server
// fills it per request; between requests each client moves it on from the
// shared half a ThreadChanged carries (docs/architecture/messaging.md →
// Threads): a reply by someone else adds to the count of a thread the
// reader is in and hasn't muted, and reading it clears it. atYou is only
// ever the server's: here it is kept while the thread counts and cleared
// by a read or a mute, and asksAtYou says when to ask the server again.

// Whether a reply names the reader, which counts them in to its thread
// when its ThreadChanged lands (@channel and @here don't).
export function namesMe(message: Message, me: string | undefined): boolean {
  return (
    !!message.threadRootId &&
    !!me &&
    !message.mentionsEntireChannel &&
    !message.mentionsHere &&
    message.mentionUserIds.includes(me)
  );
}

// The reader's half after a new shared summary (next) for the held root:
// namedIn is whether a reply since named them (namesMe).
export function viewerHalfAfter(
  root: Message,
  next: ThreadSummary,
  me: string | undefined,
  namedIn: boolean,
): Required<ThreadOverlay> {
  // A first reply has no summary to carry: the root says whether we
  // started it or were named in it (@channel and @here don't count).
  const previous = root.thread ?? {
    replyCount: 0,
    participating:
      root.author?.id === me ||
      (!root.mentionsEntireChannel &&
        !root.mentionsHere &&
        !!me &&
        root.mentionUserIds.includes(me)),
    muted: false,
    unreadCount: 0,
    atYou: false,
  };
  const added = next.replyCount - previous.replyCount;
  const byMe = next.recentAuthors[0]?.id === me;
  const participating =
    previous.participating || (added > 0 && byMe) || namedIn;
  const counts = participating && !previous.muted;
  return {
    participating,
    muted: previous.muted,
    unreadCount: Math.min(
      next.replyCount,
      previous.unreadCount + (counts && added > 0 && !byMe ? added : 0),
    ),
    atYou: counts && previous.atYou,
  };
}

// Whether a new shared summary (next) for the held root means asking the
// server whether the line is at the reader (half is the reader's half
// after it): in a thread that counts for them, a reply by someone else
// while it is not, which may mention them or reply to them, or a reply
// gone while it is, which may have been the one at them.
export function asksAtYou(
  root: Message,
  next: ThreadSummary,
  me: string | undefined,
  half: Required<ThreadOverlay>,
): boolean {
  if (!half.participating || half.muted) return false;
  const added = next.replyCount - (root.thread?.replyCount ?? 0);
  if (added > 0) return !half.atYou && next.recentAuthors[0]?.id !== me;
  return added < 0 && half.atYou;
}

// The reader's half once they read the thread, here or on another
// device.
export const readOverlay: ThreadOverlay = { unreadCount: 0, atYou: false };

// The reader's half once they mute or unmute the thread, here or on
// another device: a muted thread counts nothing, and unmuting counts
// only the replies that come after.
export function mutedOverlay(muted: boolean): ThreadOverlay {
  return muted ? { muted, unreadCount: 0, atYou: false } : { muted };
}
