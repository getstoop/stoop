// Sends an open thread's reads (useMarkThreadRead) at most once per
// reply: a reply already read, or whose read is still out, is not sent
// again when the panel comes back to it. A read that fails is forgotten,
// so the next call for it, from whichever effect is alive by then, sends
// it again. undefined when nothing was sent; else whether the read took.
export function threadReadSender(
  send: (rootId: string, replyId: string) => Promise<unknown>,
) {
  let sent = { rootId: "", replyId: "" };
  return (rootId: string, replyId: string): Promise<boolean> | undefined => {
    if (sent.rootId === rootId && sent.replyId >= replyId) return undefined;
    const before = sent;
    const mine = { rootId, replyId };
    sent = mine;
    return send(rootId, replyId).then(
      () => true,
      () => {
        if (sent === mine) sent = before;
        return false;
      },
    );
  };
}
