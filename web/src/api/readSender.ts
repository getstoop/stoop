// Tries a read gets: the first and READ_TRIES - 1 retries, the first a
// second after and each wait doubling, as a log's refresh retries
// (channelLog.ts refreshPage): about seven seconds in all.
export const READ_TRIES = 4;
const READ_RETRY_MS = 1000;

// Sends the reads of a place on screen (useMarkChannelRead,
// useMarkThreadRead) at most once per message: one already read, or
// whose read is still out, is not sent again when the list comes back to
// it or an effect runs again for it. A read that fails is tried again by
// itself, with a short back-off, while it is still due (`due`: the place
// still on screen and at its newest row, with the window's attention)
// and no newer read has gone out for the place, which makes it moot; so
// a reader who stays put at the bottom is not left unread until a focus,
// a visibility change or a new row. One that gives up is forgotten, so
// the next call for it, from whichever effect is alive by then, sends it
// again. undefined when nothing was sent; else whether the read took.
export function readSender(
  send: (place: string, id: string) => Promise<unknown>,
  due: (place: string, id: string) => boolean,
) {
  let sent = { place: "", id: "" };
  return (place: string, id: string): Promise<boolean> | undefined => {
    if (sent.place === place && sent.id >= id) return undefined;
    const before = sent;
    const mine = { place, id };
    sent = mine;
    const wanted = () => sent === mine && due(place, id);
    return (async () => {
      let delay = READ_RETRY_MS;
      for (let tries = 1; ; tries++) {
        try {
          await send(place, id);
          return true;
        } catch {
          // Tried again below while still wanted.
        }
        if (tries >= READ_TRIES || !wanted()) break;
        await new Promise((resolve) => setTimeout(resolve, delay));
        delay *= 2;
        if (!wanted()) break;
      }
      if (sent === mine) sent = before;
      return false;
    })();
  };
}
