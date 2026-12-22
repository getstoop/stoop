import { useEffect, useMemo, useRef, useState } from "react";
import { useBlockedLoaded } from "../api/blocks";
import {
  readsNewest,
  useAtEnd,
  useFollows,
  useThreadItems,
  useView,
} from "../api/channelLog";
import { hasAttention } from "../api/notifications";
import { readSender } from "../api/readSender";
import { readGaveUp, readOut, readRefused } from "../api/shownRead";
import { markThreadRead } from "../api/threads";
import { threadReadTarget } from "../core/unreads";
import { useLeavesPlace } from "./useLeavesPlace";

// An open thread is read once the window has the user's attention, as
// useMarkChannelRead reads a channel: up to the newest reply the panel
// draws (core/unreads threadReadTarget), again for each newer one,
// and muted or not, so unmuting later doesn't bring back replies already
// seen. Nothing while the panel is not at its bottom following new
// replies, stops short of the newest reply, or draws none; a reply
// already sent is not sent again when the panel comes back to it. The ThreadRead that follows sets the thread line as the
// server left it and refetches the activity and alerts the marker read
// (api/threads.ts applyThreadRead). `onScreen`
// is false until the panel shows the thread. A reply shown read as it
// landed is expected to be read here, and set right from the server when
// it is not (api/shownRead.ts), as useMarkChannelRead does.
export function useMarkThreadRead(
  spaceId: string,
  channelId: string,
  rootId: string,
  onScreen: boolean,
) {
  const items = useThreadItems(channelId, rootId);
  const view = useView(channelId, rootId);
  const atBottom = useAtEnd({ channelId, rootId });
  const follows = useFollows({ channelId, rootId });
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
  // and back sends nothing new; one that fails is tried again while the
  // panel still shows this thread at its newest reply with attention.
  const here = useRef({ spaceId, channelId, rootId, onScreen });
  here.current = { spaceId, channelId, rootId, onScreen };
  const [send] = useState(() =>
    readSender(
      (root, id) =>
        readOut(
          {
            spaceId: here.current.spaceId,
            channelId: here.current.channelId,
            rootId: root,
          },
          id,
          markThreadRead(root, id),
        ),
      (root) =>
        here.current.rootId === root &&
        here.current.onScreen &&
        hasAttention() &&
        readsNewest({ channelId: here.current.channelId, rootId: root }),
      (root) =>
        readRefused({
          spaceId: here.current.spaceId,
          channelId: here.current.channelId,
          rootId: root,
        }),
    ),
  );
  useEffect(() => {
    if (!replyId) return;
    let done = false;
    const run = () => {
      // Where the list is now, not as this render saw it: rows that
      // arrived since may have taken it off its end (MessageList).
      if (done || !hasAttention() || !readsNewest({ channelId, rootId }))
        return;
      // Out already, maybe from an earlier effect: if it gives up, this
      // effect's next focus or visibility change sends it again.
      const out = send(rootId, replyId);
      if (!out) return;
      done = true;
      void out.then((took) => {
        if (took) return;
        done = false;
        readGaveUp({ spaceId, channelId, rootId }, replyId);
      });
    };
    run();
    document.addEventListener("visibilitychange", run);
    window.addEventListener("focus", run);
    return () => {
      document.removeEventListener("visibilitychange", run);
      window.removeEventListener("focus", run);
    };
  }, [replyId, rootId, spaceId, channelId, send]);

  useLeavesPlace(spaceId, channelId, rootId, onScreen, follows);
}
