// The one rule for every message shown read as it lands
// (api/landsRead.ts readAsItLands, taken by api/ws.ts messageCreated): in
// a space channel's timeline, a conversation's, and a thread panel in
// either. Showing it read moves local state ahead of the server (a space
// channel's marker and count, a conversation's marker, an alert not
// counted), so:
//
//   anything shown read on arrival is either confirmed by the server or
//   corrected from the server within HOLD_MS.
//
// Each place (a channel's timeline, or a thread) keeps one expectation: up
// to the newest arrival shown read there, raised by every later one,
// which restarts the limit. It is met by a read confirmation for the
// place that reaches it (a ChannelRead or a ThreadRead, from this device
// or another: `confirmed`); one a confirmation already covers (the
// reader's own post, whose read came first) is expected nothing. It falls
// due when the limit passes unmet, or
// when the read is known not to be coming: the reader left the bottom or
// the place before a read covering it went out (`left`), the read
// covering it stopped trying (`gaveUp`), or the server refused the
// place's read for good (`refused`). A due expectation is dropped and
// the place asked of the server (`correct`), whose answer is taken as it
// stands, back or forward. Not while a read for the place is out
// (`sending`): an answer worked out before that read lands would show
// the arrival unread for a moment, so the correction waits for the read
// to answer. While a conversation has an expectation, its count is held:
// no answer of its list moves it (`holds`, api/dms.ts).
//
// Pure apart from its timers: the corrections are given (api/shownRead.ts).
export const HOLD_MS = 5_000;

export type Place = { spaceId: string; channelId: string; rootId?: string };

const keyOf = (place: Place) =>
  place.rootId ? `${place.channelId}/${place.rootId}` : place.channelId;

type Expectation<C> = {
  place: Place;
  // Whatever the correction needs (the query client).
  context: C;
  // The newest arrival shown read, and the newest read sent for it.
  upTo: string;
  sentTo: string;
  due: boolean;
  timer: ReturnType<typeof setTimeout>;
};

export function readLedger<C>(
  correct: (place: Place, context: C) => void,
  limit = HOLD_MS,
) {
  const expected = new Map<string, Expectation<C>>();
  // Reads out, by place, whether or not anything is expected there yet.
  const out = new Map<string, number>();
  // The newest confirmation heard, by place: an arrival at or below it is
  // read already (the reader's own post, whose read came first).
  const confirmedTo = new Map<string, string>();

  const settle = (key: string) => {
    const expectation = expected.get(key);
    if (!expectation?.due || (out.get(key) ?? 0) > 0) return;
    clearTimeout(expectation.timer);
    expected.delete(key);
    correct(expectation.place, expectation.context);
  };
  const fallDue = (key: string) => {
    const expectation = expected.get(key);
    if (!expectation) return;
    expectation.due = true;
    settle(key);
  };

  return {
    // An arrival was shown read at the place.
    shownRead(context: C, place: Place, id: string) {
      const key = keyOf(place);
      if (id <= (confirmedTo.get(key) ?? "")) return;
      const was = expected.get(key);
      clearTimeout(was?.timer);
      expected.set(key, {
        place,
        context,
        upTo: was && was.upTo > id ? was.upTo : id,
        sentTo: was?.sentTo ?? "",
        due: false,
        timer: setTimeout(() => fallDue(key), limit),
      });
    },

    // A read of the place up to id is out until `request` settles.
    sending<T>(place: Place, id: string, request: Promise<T>): Promise<T> {
      const key = keyOf(place);
      const expectation = expected.get(key);
      if (expectation && id > expectation.sentTo) expectation.sentTo = id;
      out.set(key, (out.get(key) ?? 0) + 1);
      const done = () => {
        const left = (out.get(key) ?? 1) - 1;
        if (left > 0) out.set(key, left);
        else out.delete(key);
        settle(key);
      };
      request.then(done, done);
      return request;
    },

    // The server's marker for the place moved to `marker`.
    confirmed(place: Place, marker: string) {
      const key = keyOf(place);
      if (marker > (confirmedTo.get(key) ?? "")) confirmedTo.set(key, marker);
      const expectation = expected.get(key);
      if (!expectation || marker < expectation.upTo) return;
      clearTimeout(expectation.timer);
      expected.delete(key);
    },

    // The read up to id stopped trying: an expectation it would have met
    // is due.
    gaveUp(place: Place, id: string) {
      const key = keyOf(place);
      const expectation = expected.get(key);
      if (expectation && id >= expectation.upTo) fallDue(key);
    },

    // The server refused the place's read for good.
    refused(place: Place) {
      fallDue(keyOf(place));
    },

    // The reader left the place, or its bottom: an expectation no read
    // sent covers is due; one a read covers waits for that read.
    left(place: Place) {
      const key = keyOf(place);
      const expectation = expected.get(key);
      if (expectation && expectation.sentTo < expectation.upTo) fallDue(key);
    },

    // Whether anything is expected in the channel, its threads included.
    holds(channelId: string): boolean {
      for (const { place } of expected.values()) {
        if (place.channelId === channelId) return true;
      }
      return false;
    },
  };
}
