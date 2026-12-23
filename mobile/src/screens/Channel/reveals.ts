// Whether the channel screen, or the thread screen with its replies,
// shows a message that has arrived, or will as it lands, rather than
// leaving it out of the reader's view: what decides if it rings in a
// direct message or a thread on screen (notifications/quiet.ts). It goes
// by what the read rule does (unseen.ts, readPass.ts), so that what is
// read as it lands says nothing, and what is left unread rings. An
// activity item may come before its message or after it: before, the edge
// answers; after, what is seen does, though the row has since pushed the
// list off the edge.

export type Revealing = {
  // What a read waits for is there: the channel and the session, with the
  // channel not still on its way to a message it is opened at; or a
  // thread's replies, drawn.
  loaded: boolean;
  // The newest message seen (unseen.ts), "" with none.
  seenTo: string;
  // The range stops short of the newest message.
  hasNewer: boolean;
  // The reader is at the newest edge of the list.
  atEdge: boolean;
  // The list is held at that edge, wherever it is just now (edgeHold).
  holding: boolean;
};

export function reveals(messageId: string, { loaded, seenTo, hasNewer, atEdge, holding }: Revealing): boolean {
  return loaded && (messageId <= seenTo || (!hasNewer && (atEdge || holding)));
}
