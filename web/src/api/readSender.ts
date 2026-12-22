import { RETRY_BASE_MS, RETRY_CAP_MS, retryable } from "./retry";

// Sends the reads of a place on screen (useMarkChannelRead,
// useMarkThreadRead) at most once per message, and tries a failed one
// again while it is still due and no newer read has gone out for the
// place (docs/architecture/web.md → The message list). A refusal that
// asking again will not change is told to `refused`. One that stops is
// forgotten, so the next call for it sends it again. undefined when
// nothing was sent; else whether the read took.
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
