import { useEffect, useMemo, useRef } from "react";
import { useBlockedLoaded } from "../api/blocks";
import { useAtBottom, useThreadItems, useView } from "../api/channelLog";
import { hasAttention } from "../api/notifications";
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
// is false until the panel shows the thread.
export function useMarkThreadRead(
  spaceId: string,
  channelId: string,
  rootId: string,
  onScreen: boolean,
) {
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
  // The newest reply sent for the thread shown, so scrolling away and
  // back sends nothing new.
  const sent = useRef({ rootId: "", replyId: "" });
  useEffect(() => {
    if (!replyId) return;
    let done = false;
    const run = () => {
      if (done || !hasAttention()) return;
      done = true;
      const before = sent.current;
      if (before.rootId === rootId && before.replyId >= replyId) return;
      sent.current = { rootId, replyId };
      markThreadRead(rootId, replyId).catch(() => {
        done = false;
        if (sent.current.replyId === replyId) sent.current = before;
      });
    };
    run();
    document.addEventListener("visibilitychange", run);
    window.addEventListener("focus", run);
    return () => {
      document.removeEventListener("visibilitychange", run);
      window.removeEventListener("focus", run);
    };
  }, [replyId, rootId]);
}
