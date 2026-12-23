// Whether the channel screen shows a message that has arrived, or will as
// it lands, rather than leaving it out of the reader's view: what decides
// if it rings in a direct message on screen (notifications/quiet.ts). An
// activity item may come before its message or after it: before, the edge
// answers; after, what is seen does, though the row has since pushed the
// list off the edge.

export type Revealing = {
  // The channel and the session are there, and the channel is not still on
  // its way to a message it is opened at.
  loaded: boolean;
  // The newest message seen (unseen.ts), "" with none.
  seenTo: string;
  // The range stops short of the channel's newest message.
  hasNewer: boolean;
  // The reader is at the newest edge of the list.
  atEdge: boolean;
  // The list is held at that edge, wherever it is just now (edgeHold).
  holding: boolean;
};

export function reveals(messageId: string, { loaded, seenTo, hasNewer, atEdge, holding }: Revealing): boolean {
  return loaded && (messageId <= seenTo || (!hasNewer && (atEdge || holding)));
}
