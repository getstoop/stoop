import type { Message, ThreadSummary } from "../gen/stoop/chat/v1/message_pb";
import type { ThreadOverlay } from "./channelLog";
import type { ChannelLog } from "./channelLog/types";

// The reader's own half of a thread summary as replies arrive. The server
// fills it per request; between requests each client moves it on from the
// shared half a ThreadChanged carries (docs/architecture/messaging.md →
// Threads): a reply by someone else adds to the count of a thread the
// reader is in and hasn't muted, and reading it clears it. atYou is only
// ever the server's: here it is kept while the thread counts and cleared
// by a read or a mute, and the server is asked again when it may have
// changed (api/threads.ts recheckAtYou).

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
// after it): a reply gone while it is, which may have been the one at
// them. A reply that is at them says so itself, as the server's
// ActivityItemCreated.
export function asksAtYou(
  root: Message,
  next: ThreadSummary,
  half: Required<ThreadOverlay>,
): boolean {
  return half.atYou && next.replyCount < (root.thread?.replyCount ?? 0);
}

// The reader's half once they read the thread to its newest reply, here
// or on another device.
export const readOverlay: ThreadOverlay = { unreadCount: 0, atYou: false };

// Whether a thread read whose marker is `marker` reads everything the
// held root's line counts, so the line can clear (readOverlay). A read
// names the newest reply its device drew, so the marker can stop short
// of the thread's newest. It clears when the log holds every live reply
// the root's summary counts and the marker is at or past the newest of
// them; a line already clear stays so. Otherwise the log cannot tell
// what is left unread (a reply held past the marker, replies the summary
// counts that are not held, as for a thread line in a timeline whose
// thread is not open, or no marker) and the server must be asked for
// the reader's half. A reply of the reader's own past the marker asks
// too: the safe side, as the server moves the author's marker anyway.
export function threadReadClears(
  log: ChannelLog,
  rootId: string,
  marker: string,
): boolean {
  const thread = log.rows.get(rootId)?.thread;
  if (!thread || (thread.unreadCount === 0 && !thread.atYou)) return true;
  if (!marker) return false;
  let held = 0;
  let newest = "";
  for (const row of log.rows.values()) {
    if (row.threadRootId !== rootId || row.deleted) continue;
    held++;
    if (row.id > newest) newest = row.id;
  }
  return held >= thread.replyCount && marker >= newest;
}

// The reader's half once they mute or unmute the thread, here or on
// another device: a muted thread counts nothing, and unmuting counts
// only the replies that come after.
export function mutedOverlay(muted: boolean): ThreadOverlay {
  return muted ? { muted, unreadCount: 0, atYou: false } : { muted };
}
