// Sends the reads of a place on screen (useMarkChannelRead,
// useMarkThreadRead) at most once per message: one already read, or
// whose read is still out, is not sent again when the list comes back to
// it or an effect runs again for it. A read that fails is forgotten,
// so the next call for it, from whichever effect is alive by then, sends
// it again. undefined when nothing was sent; else whether the read took.
export function readSender(
  send: (place: string, id: string) => Promise<unknown>,
) {
  let sent = { place: "", id: "" };
  return (place: string, id: string): Promise<boolean> | undefined => {
    if (sent.place === place && sent.id >= id) return undefined;
    const before = sent;
    const mine = { place, id };
    sent = mine;
    return send(place, id).then(
      () => true,
      () => {
        if (sent === mine) sent = before;
        return false;
      },
    );
  };
}
