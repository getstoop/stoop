import type { Message, ThreadSummary } from "../gen/stoop/chat/v1/message_pb";
import type { ThreadRead } from "../gen/stoop/realtime/v1/realtime_pb";
import {
  type ChannelLog,
  type ThreadOverlay,
  withThreadOverlay,
} from "./channelLog";

// The reader's own half of a thread summary as replies arrive. The server
// fills it per request; between requests each client moves it on from the
// shared half a ThreadChanged carries (docs/architecture/messaging.md →
// Threads): a reply by someone else adds to the count of a thread the
// reader is in and hasn't muted, and a read sets it as the server says. atYou is only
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
// namedIn is whether a reply since named them (namesMe), and read the
// ThreadRead that came first and already counted the change (readCovering):
// its count stands instead of the change adding to it, which also gives a
// root that had no summary when the read came its count.
export function viewerHalfAfter(
  root: Message,
  next: ThreadSummary,
  me: string | undefined,
  namedIn: boolean,
  read?: ThreadReadMark,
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
  if (read) {
    return {
      participating,
      muted: previous.muted,
      unreadCount: counts ? Math.min(next.replyCount, read.unreadCount) : 0,
      atYou: counts && read.unreadCount > 0 && read.atYou,
    };
  }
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

// The reader's half after a read of the thread, as its ThreadRead says
// it: the server works it out as the read commits, since the marker can
// stop short of the newest reply. A server from before it sent none,
// which reads as all read.
export function readOverlay(
  read: Pick<ThreadRead, "unreadCount" | "atYou">,
): ThreadOverlay {
  return {
    unreadCount: read.unreadCount,
    atYou: read.unreadCount > 0 && read.atYou,
  };
}

// The newest ThreadRead a log took for a root: the root's seq its count
// is as of, its marker, and the count.
export type ThreadReadMark = {
  seq: number;
  marker: string;
  unreadCount: number;
  atYou: boolean;
};

// A ThreadRead into the log. Two reads are ordered by their markers,
// which only move forward, and two at the same marker by their seqs, the
// later having seen a reply the earlier had not: a read behind the
// newest taken is dropped, as the events of two reads can arrive in
// either order. Its count is as of the root's seq (rootSeq), so it is
// taken when that is at or past the held root's, and remembered
// (ThreadReadMark): a ThreadChanged at or below it is in the count
// already (readCovering), and a root that had no summary takes the count
// when its first ThreadChanged brings one. Below the held root's seq, the
// log holds a change the count does not take in (a reply, or a reaction
// on the root, which moves its seq too), so the count stays as held and
// `recheck` says the server must be asked for the reader's half. A
// server that sends no seq (0) is taken at its word, as before.
export function withThreadRead(
  log: ChannelLog,
  read: Pick<
    ThreadRead,
    "rootMessageId" | "lastReadMessageId" | "unreadCount" | "atYou" | "rootSeq"
  >,
): { log: ChannelLog; recheck: boolean } {
  const rootId = read.rootMessageId;
  const root = log.rows.get(rootId);
  if (!root) return { log, recheck: false };
  const seq = Number(read.rootSeq);
  const marker = read.lastReadMessageId;
  const taken = log.threadReads[rootId];
  if (
    taken &&
    (marker < taken.marker || (marker === taken.marker && seq <= taken.seq))
  ) {
    return { log, recheck: false };
  }
  if (seq > 0 && seq < Number(root.seq)) return { log, recheck: true };
  const next = withThreadOverlay(log, rootId, readOverlay(read));
  if (seq === 0) return { log: next, recheck: false };
  const mark = {
    seq,
    marker,
    unreadCount: read.unreadCount,
    atYou: read.atYou,
  };
  return {
    log: { ...next, threadReads: { ...next.threadReads, [rootId]: mark } },
    recheck: false,
  };
}

// The ThreadRead the log took whose count takes in a ThreadChanged at
// seq for rootId, if any.
export function readCovering(
  log: ChannelLog,
  rootId: string,
  seq: bigint,
): ThreadReadMark | undefined {
  const taken = log.threadReads[rootId];
  return taken && Number(seq) <= taken.seq ? taken : undefined;
}

// The reader's half once they mute or unmute the thread, here or on
// another device: a muted thread counts nothing, and unmuting counts
// only the replies that come after.
export function mutedOverlay(muted: boolean): ThreadOverlay {
  return muted ? { muted, unreadCount: 0, atYou: false } : { muted };
}
