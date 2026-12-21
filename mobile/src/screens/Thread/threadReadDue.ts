// How the thread screen keeps the reader's marker in a thread at the
// newest reply it draws, as readPass.ts does for a channel: a read names
// that reply (MarkThreadRead's replyId), so the server reads up to it and
// never past it, however many replies came after that the screen has not
// drawn yet (a return to the app before its socket has caught up, a
// retry that beats the catch-up). The marker only moves forward on the
// server, so naming a reply behind it is harmless.

import type { ReadMemory } from "../Channel/readPass";

export type ThreadShown = {
  // The "New" line is placed and the replies are drawn.
  ready: boolean;
  // The newest reply drawn (core/unreads newestToRead over the replies): one
  // by someone the reader blocked counts, drawn as its placeholder, as in
  // the channel; a deleted reply is not in the list. "" with none.
  newestId: string;
  // The root's count of replies by others after the reader's marker.
  unread: number;
  // The screen is on top with the app open.
  onScreen: boolean;
  // The replies stop short of the thread's newest, whose newest drawn is
  // not the thread's.
  hasNewer: boolean;
};

// Whether the thread owes a read now, given the reply this screen last
// marked: a newer reply drawn, or a count that came back above nothing
// (a page read on the server before the read landed after it), so the
// read wins; that one names the same reply again. A reply of the
// reader's own counts like any other: the server says when their post
// moved their marker (ThreadRead), and a post through a token moves
// nothing.
export function threadReadDue(shown: ThreadShown, marked: string): boolean {
  if (!shown.ready || !shown.onScreen || shown.hasNewer || !shown.newestId) return false;
  return shown.newestId > marked || shown.unread > 0;
}

// One pass over what the thread screen draws: reads up to its newest
// reply when one is due. Resolves false when the read failed, which the
// screen asks for again after a moment, naming what it draws by then.
export function readThreadShown(
  memory: ReadMemory,
  shown: ThreadShown,
  read: (replyId: string) => Promise<unknown>,
): Promise<boolean> | undefined {
  const { marked } = memory;
  if (!threadReadDue(shown, marked.current)) return;
  marked.current = shown.newestId;
  return read(shown.newestId).then(
    () => true,
    () => {
      if (marked.current === shown.newestId) marked.current = "";
      return false;
    },
  );
}
