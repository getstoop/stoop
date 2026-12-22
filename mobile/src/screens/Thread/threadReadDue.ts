// Whether a thread on screen owes MarkThreadRead now, given the reply count
// it last settled at (readAt; -1 for none yet, or for a read asked for
// again): "done" when nothing changed since and nothing is unread, else
// "read". At -1 it is always a read: the first of an opening, and one
// after a failure. A reply of the reader's own counts like any other: the
// server says when their post moved their marker (ThreadRead), and a
// post through a token moves nothing.
export function threadReadDue(readAt: number, replyCount: number, unread: number): "done" | "read" {
  return readAt === replyCount && unread === 0 ? "done" : "read";
}
