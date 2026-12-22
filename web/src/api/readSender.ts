import { RETRY_BASE_MS, RETRY_CAP_MS, retryable } from "./retry";

// Sends the reads of a place on screen (useMarkChannelRead,
// useMarkThreadRead) at most once per message: one already read, or
// whose read is still out, is not sent again when the list comes back to
// it or an effect runs again for it. A read that fails is tried again by
// itself, a second after and the wait doubling up to RETRY_CAP_MS (as a
// log's catch-up, api/retry.ts), for as long as it is still due (`due`:
// the place still on screen and at its newest row, with the window's
// attention) and no newer read has gone out for the place, which makes
// it moot; so a reader who stays put at the bottom is read once the
// server can take it, with no focus, visibility change or new row. A
// refusal that will not change by asking again (retryable) stops at once
// and is told to `refused`, so the place is set right from the server
// (api/shownRead.ts) rather than tried forever. One that stops is
// forgotten, so the next call for it, from whichever effect is alive by
// then, sends it again. undefined when nothing was sent; else whether
// the read took.
export function readSender(
  send: (place: string, id: string) => Promise<unknown>,
  due: (place: string, id: string) => boolean,
  refused: (place: string, id: string) => void = () => {},
) {
  let sent = { place: "", id: "" };
  return (place: string, id: string): Promise<boolean> | undefined => {
    if (sent.place === place && sent.id >= id) return undefined;
    const before = sent;
    const mine = { place, id };
    sent = mine;
    const wanted = () => sent === mine && due(place, id);
    return (async () => {
      let delay = RETRY_BASE_MS;
      for (;;) {
        try {
          await send(place, id);
          return true;
        } catch (err) {
          if (!retryable(err)) {
            if (sent === mine) sent = before;
            refused(place, id);
            return false;
          }
        }
        if (!wanted()) break;
        await new Promise((resolve) => setTimeout(resolve, delay));
        delay = Math.min(delay * 2, RETRY_CAP_MS);
        if (!wanted()) break;
      }
      if (sent === mine) sent = before;
      return false;
    })();
  };
}
