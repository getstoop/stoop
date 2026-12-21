import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { useBlockedLoaded } from "../api/blocks";
import {
  followsNewest,
  useAtBottom,
  useThreadItems,
  useView,
} from "../api/channelLog";
import { releaseCount } from "../api/dms";
import { hasAttention } from "../api/notifications";
import { readSender } from "../api/readSender";
import { markThreadRead } from "../api/threads";
import { threadReadTarget } from "../core/unreads";

// An open thread is read once the window has the user's attention, as
// useMarkChannelRead reads a channel: up to the newest reply the panel
// draws (core/unreads threadReadTarget), again for each newer one,
// and muted or not, so unmuting later doesn't bring back replies already
// seen. Nothing while the panel is not at its bottom following new
// replies, stops short of the newest reply, or draws none; a reply
// already sent is not sent again when the panel comes back to it. The ThreadRead that follows sets the thread line as the
// server left it and refetches the activity and alerts the marker read
// (api/threads.ts applyThreadRead). `onScreen`
// is false until the panel shows the thread. In a conversation a read
// that fails, or that the panel leaves without sending, lets go of the
// conversation's held count (api/dms.ts holdCount), as useMarkChannelRead
// does.
export function useMarkThreadRead(
  spaceId: string,
  channelId: string,
  rootId: string,
  onScreen: boolean,
) {
  const queryClient = useQueryClient();
  const items = useThreadItems(channelId, rootId);
  const view = useView(channelId, rootId);
  const atBottom = useAtBottom({ channelId, rootId });
  // As the channel's: no reply is drawn before the block list answers.
  const blocksLoaded = useBlockedLoaded() || spaceId === "";
  const replyId = useMemo(
    () =>
      onScreen && blocksLoaded
        ? threadReadTarget(items, rootId, view, atBottom)
        : "",
    [onScreen, blocksLoaded, items, rootId, view, atBottom],
  );
  // Each reply read once (api/readSender.ts), so scrolling away
  // and back sends nothing new.
  const [send] = useState(() => readSender(markThreadRead));
  useEffect(() => {
    if (!replyId) return;
    let done = false;
    // Sent from here, or out already from an earlier effect, which lets
    // go of a held count itself if it fails: leaving then lets go of
    // nothing, so a hold taken since for a newer arrival stays.
    let spoken = false;
    const run = () => {
      // Where the list is now, not as this render saw it: rows that
      // arrived since may have taken it off the bottom (MessageList).
      if (done || !hasAttention() || !followsNewest({ channelId, rootId }))
        return;
      // Out already, maybe from an earlier effect: if it fails, this
      // effect's next focus or visibility change sends it again.
      const out = send(rootId, replyId);
      spoken = true;
      if (!out) return;
      done = true;
      void out.then((took) => {
        if (took) return;
        done = false;
        if (spaceId === "") releaseCount(queryClient, channelId);
      });
    };
    run();
    document.addEventListener("visibilitychange", run);
    window.addEventListener("focus", run);
    return () => {
      document.removeEventListener("visibilitychange", run);
      window.removeEventListener("focus", run);
      if (!spoken && spaceId === "") releaseCount(queryClient, channelId);
    };
  }, [replyId, rootId, spaceId, channelId, queryClient, send]);
}
