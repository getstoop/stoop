import type { Message, ThreadSummary } from "../gen/stoop/chat/v1/message_pb";
import type { ThreadOverlay } from "./channelLog";

// The reader's own half of a thread summary as replies arrive. The server
// fills it per request; between requests each client moves it on from the
// shared half a ThreadChanged carries (docs/architecture/messaging.md →
// Threads): a reply by someone else adds to the count of a thread the
// reader is in and hasn't muted, and reading it clears it.

// What a new reply means for the reader, noted from its MessageCreated
// until its ThreadChanged lands. named: it names them, which counts them
// in to the thread (@channel and @here don't). atMe: it mentions them,
// @channel and @here included, or replies to one of their messages, as
// the server's mention and reply activity items do.
export type ReplyNote = { named: boolean; atMe: boolean };

// The note for a reply, or undefined when it means nothing to the reader.
// A reply from someone the reader blocked is never at them: the server
// writes them no item for it.
export function noteOf(
  message: Message,
  me: string | undefined,
  fromBlocked = false,
): ReplyNote | undefined {
  if (!message.threadRootId || !me || message.author?.id === me) return;
  const named = namesMe(message, me);
  const atMe =
    !fromBlocked &&
    (message.mentionUserIds.includes(me) || message.replyTo?.author?.id === me);
  return named || atMe ? { named, atMe } : undefined;
}

// A note on top of one still waiting for its ThreadChanged: two replies
// can land before the first one's summary does.
export function withNote(
  pending: ReplyNote | undefined,
  note: ReplyNote,
): ReplyNote {
  return pending
    ? { named: pending.named || note.named, atMe: pending.atMe || note.atMe }
    : note;
}

// Whether a reply names the reader (@channel and @here don't).
function namesMe(message: Message, me: string): boolean {
  return (
    !message.mentionsEntireChannel &&
    !message.mentionsHere &&
    message.mentionUserIds.includes(me)
  );
}

// The reader's half after a new shared summary (next) for the held root:
// note is what a reply since meant for them (noteOf).
export function viewerHalfAfter(
  root: Message,
  next: ThreadSummary,
  me: string | undefined,
  note: ReplyNote | undefined,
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
    previous.participating || (added > 0 && byMe) || !!note?.named;
  const counts = participating && !previous.muted;
  const counted = counts && added > 0 && !byMe;
  return {
    participating,
    muted: previous.muted,
    unreadCount: Math.min(
      next.replyCount,
      previous.unreadCount + (counted ? added : 0),
    ),
    atYou: counts && (previous.atYou || (counted && !!note?.atMe)),
  };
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
