import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useBlockedLoaded } from "../api/blocks";
import {
  followsNewest,
  useAtBottom,
  useChannelItems,
  useView,
} from "../api/channelLog";
import { releaseCount, useChannelRecord } from "../api/dms";
import { hasAttention } from "../api/notifications";
import { readSender } from "../api/readSender";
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
//
// A conversation's count holds while a message read as it landed waits
// for this read (api/dms.ts holdCount), and the read's ChannelRead lets
// it go. So a read that fails, or that the page leaves without sending,
// lets it go itself, and the count then counts what is still unread.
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

  // Each message read once (api/readSender.ts): the list coming back to
  // its bottom, or a reload's settling, sends no second read for it.
  const space = useRef(spaceId);
  space.current = spaceId;
  const [send] = useState(() =>
    readSender((channel, id) =>
      markChannelRead(queryClient, space.current, channel, id),
    ),
  );
  useEffect(() => {
    if (!target || !onScreen) return;
    let done = false;
    // Sent from here, or out already from an earlier effect, which lets
    // go of a held count itself if it fails: leaving then lets go of
    // nothing, so a hold taken since for a newer arrival stays.
    let spoken = false;
    const run = () => {
      // Where the list is now, not as this render saw it: rows that
      // arrived since may have taken it off the bottom (MessageList).
      if (done || !hasAttention() || !followsNewest({ channelId })) return;
      const out = send(channelId, target);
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
  }, [target, onScreen, channelId, spaceId, queryClient, send]);
}
