import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { useView } from "../api/channelLog";
import { useChannelRecord } from "../api/dms";
import { hasAttention } from "../api/notifications";
import { channelReadTarget, markChannelRead } from "../api/unreads";
import { useConnectionStore } from "../stores/connection";

// While a channel's timeline is on screen and the window has attention,
// move the server-side read marker to the channel's newest message once
// the loaded window reaches past the marker (channelReadTarget). Runs
// when the channel changes, when a page or a new message moves the
// window's end, when the timeline comes back on screen, and when focus
// returns. A message that lands in such a window with attention is shown
// read as it arrives (api/ws.ts), and the server hears of it from here,
// the one place that speaks for the channel on screen: the record it left
// is read during the same render as the cache patch that re-ran this.
// `onScreen` is false while the page shows the channel without its
// timeline (a voice room's stage with its chat hidden or replaced) or a
// followed link's jump is still out, and then the channel is not being
// read (routes/Channel/beingRead.ts).
export function useMarkChannelRead(
  spaceId: string,
  channelId: string,
  onScreen: boolean,
) {
  const queryClient = useQueryClient();
  const { channel } = useChannelRecord(spaceId, channelId);
  const view = useView(channelId);
  const setActiveChannel = useConnectionStore((s) => s.setActiveChannel);
  const target = channel ? channelReadTarget(channel, view) : "";

  useEffect(() => {
    if (!onScreen) return;
    setActiveChannel(channelId);
    return () => setActiveChannel(null);
  }, [channelId, onScreen, setActiveChannel]);

  useEffect(() => {
    if (!target || !onScreen) return;
    let done = false;
    const run = () => {
      if (done || !hasAttention()) return;
      done = true;
      markChannelRead(queryClient, spaceId, channelId, target).catch(() => {
        done = false;
      });
    };
    run();
    document.addEventListener("visibilitychange", run);
    window.addEventListener("focus", run);
    return () => {
      document.removeEventListener("visibilitychange", run);
      window.removeEventListener("focus", run);
    };
  }, [target, onScreen, channelId, spaceId, queryClient]);
}
