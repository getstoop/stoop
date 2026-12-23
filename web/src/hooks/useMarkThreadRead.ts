import { useCallback, useEffect, useState } from "react";
import { useRow, useThreadItems, useView } from "../api/channelLog";
import { markThreadRead, newestReply } from "../api/threads";
import { type Reached, reachedAfter, readTarget } from "../api/unreads";
import { useConnectionStore } from "../stores/connection";
import { useSendRead } from "./useSendRead";

// An open thread is read by the rule a channel is (useMarkChannelRead):
// once what the reader reached in it, by a page of replies or by the bottom
// of its list, is past their marker (readTarget). Muted or not, so
// unmuting later doesn't bring back replies already seen. The ThreadRead
// that answers is what reads the thread's activity and clears the alerts
// counted against its marker.
export function useMarkThreadRead(channelId: string, rootId: string) {
  const view = useView(channelId, rootId);
  const newest = newestReply(useThreadItems(channelId, rootId), rootId, view);
  const summary = useRow(channelId, rootId)?.thread;
  const atBottom = useConnectionStore((s) => s.threadAtBottom);
  const [held, setReached] = useState<Reached | null>(null);
  const reached = reachedAfter(held, {
    timelineId: rootId,
    view,
    newestId: newest.held,
    atBottom,
    lastMessageId: newest.ofThread,
  });
  if (reached !== held) setReached(reached);

  // The same thread opened on another reply mounts anew, and its first
  // render still has the view of the opening it replaces, closed only as
  // this one mounts: what arrived there out of view is not read by it.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const target =
    mounted && summary
      ? readTarget(summary.lastReadMessageId, newest.ofThread, reached)
      : "";
  const send = useCallback(
    (replyId: string) => markThreadRead(channelId, rootId, replyId),
    [channelId, rootId],
  );
  useSendRead(target, send);
}
