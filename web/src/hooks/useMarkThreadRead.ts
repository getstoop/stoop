import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import { useBlockedLoaded } from "../api/blocks";
import { useThreadItems, useView } from "../api/channelLog";
import { readFailed } from "../api/dms";
import { hasAttention } from "../api/notifications";
import { markThreadRead } from "../api/threads";
import { threadReadTarget } from "../core/unreads";

// An open thread is read once the window has the user's attention, as
// useMarkChannelRead reads a channel: up to the newest reply the panel
// draws (core/unreads threadReadTarget), again for each newer one,
// and muted or not, so unmuting later doesn't bring back replies already
// seen. Nothing while the panel stops short of the newest reply, or
// draws none. The ThreadRead that follows sets the thread line as the
// server left it and refetches the activity and alerts the marker read
// (api/threads.ts applyThreadRead). `onScreen`
// is false until the panel shows the thread. In a conversation a read
// that fails, or that the panel leaves without sending, lets go of the
// thread's held count it would have covered (api/dms.ts holdCount), as
// useMarkChannelRead does.
export function useMarkThreadRead(
  spaceId: string,
  channelId: string,
  rootId: string,
  onScreen: boolean,
) {
  const queryClient = useQueryClient();
  const items = useThreadItems(channelId, rootId);
  const view = useView(channelId, rootId);
  // As the channel's: no reply is drawn before the block list answers.
  const blocksLoaded = useBlockedLoaded() || spaceId === "";
  const replyId = useMemo(
    () =>
      onScreen && blocksLoaded ? threadReadTarget(items, rootId, view) : "",
    [onScreen, blocksLoaded, items, rootId, view],
  );
  useEffect(() => {
    if (!replyId) return;
    let done = false;
    const run = () => {
      if (done || !hasAttention()) return;
      done = true;
      markThreadRead(rootId, replyId).catch(() => {
        done = false;
        if (spaceId === "") readFailed(queryClient, channelId, rootId, replyId);
      });
    };
    run();
    document.addEventListener("visibilitychange", run);
    window.addEventListener("focus", run);
    return () => {
      document.removeEventListener("visibilitychange", run);
      window.removeEventListener("focus", run);
      if (!done && spaceId === "")
        readFailed(queryClient, channelId, rootId, replyId);
    };
  }, [replyId, rootId, spaceId, channelId, queryClient]);
}
