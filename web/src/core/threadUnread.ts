import type { Message, ThreadSummary } from "../gen/stoop/chat/v1/message_pb";
import type { ThreadOverlay } from "./channelLog";

// The reader's own half of a thread summary as replies arrive. The server
// fills it per request; between requests each client moves it on from the
// shared half a ThreadChanged carries (docs/architecture/messaging.md →
// Threads): a reply by someone else adds to the count of a thread the
// reader is in, or of any in a one-to-one conversation, unless they muted
// it, and reading it all clears it (a read may stop short of the newest
// reply). atYou is only ever the server's: here it is kept while the
// thread counts and cleared by a whole read or a mute, and the server is
// asked again when it may have changed (web's api/threads.ts recheckAtYou,
// mobile's channelEngine askThreadLine).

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
// namedIn is whether a reply since named them (namesMe), oneToOne whether
// the conversation is between two people (dmIsOneToOne), where every reply
// is for the other one, in the thread or not.
export function viewerHalfAfter(
  root: Message,
  next: ThreadSummary,
  me: string | undefined,
  namedIn: boolean,
  oneToOne: boolean,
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
    lastReadMessageId: "",
  };
  const added = next.replyCount - previous.replyCount;
  const byMe = next.recentAuthors[0]?.id === me;
  const participating =
    previous.participating || (added > 0 && byMe) || namedIn;
  const counts = (participating || oneToOne) && !previous.muted;
  return {
    participating,
    muted: previous.muted,
    unreadCount: Math.min(
      next.replyCount,
      previous.unreadCount + (counts && added > 0 && !byMe ? added : 0),
    ),
    atYou: counts && previous.atYou,
    lastReadMessageId: previous.lastReadMessageId,
  };
}

// Whether a new shared summary (next) for the held root means asking the
// server for the reader's half (half is that half after it): a reply gone
// while the line shows unread or is at them, which may have been the
// unread one, or the one at them. No later read need clear it: with that
// reply gone, nothing may be past their marker. A reply that is at them says so itself, as the server's
// ActivityItemCreated.
export function asksAtYou(
  root: Message,
  next: ThreadSummary,
  half: Required<ThreadOverlay>,
): boolean {
  return (
    (half.unreadCount > 0 || half.atYou) &&
    next.replyCount < (root.thread?.replyCount ?? 0)
  );
}

// The reader's half once they read the thread, here or on another
// device: lastReadMessageId is where that left their marker.
export function readOverlay(lastReadMessageId: string): ThreadOverlay {
  return { unreadCount: 0, atYou: false, lastReadMessageId };
}

// Where the "New messages" line goes as a thread opens: after this id,
// above the first reply new to the reader (firstNewMessageId). That is
// their read marker, or for a thread they never read its root, which comes
// before every reply. Null, for no line, when they muted the thread or
// nothing in it is unread. The count alone can't say so of a thread they
// are not in: outside a one-to-one conversation it counts nothing there,
// and the thread is all new until they read it.
// The root must be one ListMessages or ListChanges answered with: no other
// copy has the reader's half.
export function threadNewAfterId(root: Message): string | null {
  const { thread } = root;
  if (!thread || thread.muted) return null;
  const { lastReadMessageId, participating, unreadCount } = thread;
  if (!unreadCount && (participating || lastReadMessageId)) return null;
  return lastReadMessageId || root.id;
}

// The reader's half once they mute or unmute the thread, here or on
// another device: a muted thread counts nothing, and unmuting counts
// only the replies that come after.
export function mutedOverlay(muted: boolean): ThreadOverlay {
  return muted ? { muted, unreadCount: 0, atYou: false } : { muted };
}
