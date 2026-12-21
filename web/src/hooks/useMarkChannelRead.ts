import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { useBlockedLoaded } from "../api/blocks";
import { useAtBottom, useChannelItems, useView } from "../api/channelLog";
import { useChannelRecord } from "../api/dms";
import { hasAttention } from "../api/notifications";
import { markChannelRead, readOnArrivalTarget } from "../api/unreads";
import { channelReadTarget } from "../core/unreads";
import { useConnectionStore } from "../stores/connection";

// While a channel's timeline is on screen, following its newest row,
// and the window has attention, keep the server-side read marker at the
// newest message the timeline draws (core/unreads channelReadTarget):
// from the channel's log, never the channels query, which can answer
// before the log has caught up. Nothing while the timeline is not at its
// bottom (not landed yet, or scrolled up: an arrival there is counted on
// the pill, not brought into view) or stops short of the newest row.
// Runs when the channel changes, when a new row is drawn, when the
// timeline comes back to its bottom or on screen, and when focus returns. A message that lands while the
// channel has attention is shown read as it arrives (api/ws.ts), and the
// server hears of it from here, the one place that speaks for the
// channel on screen. `onScreen` is false while the page shows the
// channel without its timeline (a voice room's stage with its chat
// hidden or replaced), and then the channel is not being read.
export function useMarkChannelRead(
  spaceId: string,
  channelId: string,
  onScreen: boolean,
) {
  const queryClient = useQueryClient();
  const { channel } = useChannelRecord(spaceId, channelId);
  const rows = useChannelItems(channelId);
  const view = useView(channelId);
  const atBottom = useAtBottom({ channelId });
  // A space's timeline draws no message before the block list has
  // answered (MessageList useBlockedRows); a conversation hides nobody.
  const blocksLoaded = useBlockedLoaded() || spaceId === "";
  const target =
    channel && blocksLoaded
      ? channelReadTarget(
          channel,
          rows,
          view,
          atBottom,
          readOnArrivalTarget(channel) !== "",
        )
      : "";
  const setActiveChannel = useConnectionStore((s) => s.setActiveChannel);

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
