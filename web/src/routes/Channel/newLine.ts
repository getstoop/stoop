// Where a channel's "New messages" line is drawn from: the read marker as
// it was when its timeline came on screen. `opening` numbers each time it
// did, so a line landed on in one is landed on afresh in the next.
export interface NewLine {
  channelId: string;
  afterId: string;
  opening: number;
  away: boolean;
}

let openings = 0;

// The line now, given the channel's read marker; `held` itself when nothing
// moved. It is taken once, so it doesn't chase the marker as the page reads
// the channel. While the timeline is away from the screen (a voice room's
// chat hidden, replaced or covered) nothing is drawn from it, so it follows
// the marker, and coming back finds it where the marker is by then.
export function newLineFrom(
  held: NewLine | null,
  now: { channelId: string; markerId: string; away: boolean },
): NewLine {
  const { channelId, markerId, away } = now;
  const fresh =
    held?.channelId !== channelId ||
    (away && (!held.away || held.afterId !== markerId));
  if (fresh) return { channelId, afterId: markerId, opening: ++openings, away };
  return held.away === away ? held : { ...held, away };
}
