import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useBlockedLoaded } from "../api/blocks";
import {
  readsNewest,
  useAtEnd,
  useChannelItems,
  useFollows,
  useView,
} from "../api/channelLog";
import { useChannelRecord } from "../api/dms";
import { hasAttention } from "../api/notifications";
import { readSender } from "../api/readSender";
import { readGaveUp, readOut, readRefused } from "../api/shownRead";
import { markChannelRead, readOnArrivalTarget } from "../api/unreads";
import { channelReadTarget } from "../core/unreads";
import { useConnectionStore } from "../stores/connection";
import { useLeavesPlace } from "./useLeavesPlace";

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
// A message shown read as it landed is expected to be read by this hook
// (api/shownRead.ts): each read it sends is out until it answers, one
// that stops trying or is refused for good, and the reader leaving the
// channel or its bottom first, have the channel set right from the
// server.
export function useMarkChannelRead(
  spaceId: string,
  channelId: string,
  onScreen: boolean,
) {
  const queryClient = useQueryClient();
  const { channel } = useChannelRecord(spaceId, channelId);
  const rows = useChannelItems(channelId);
  const view = useView(channelId);
  const atBottom = useAtEnd({ channelId });
  const follows = useFollows({ channelId });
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
  // its bottom, or a reload's settling, sends no second read for it. A
  // read that fails is tried again while this channel is still on screen
  // at its newest row with the window's attention.
  const here = useRef({ spaceId, channelId, onScreen });
  here.current = { spaceId, channelId, onScreen };
  const [send] = useState(() =>
    readSender(
      (channel, id) =>
        readOut(
          { spaceId: here.current.spaceId, channelId: channel },
          id,
          markChannelRead(queryClient, here.current.spaceId, channel, id),
        ),
      (channel) =>
        here.current.channelId === channel &&
        here.current.onScreen &&
        hasAttention() &&
        readsNewest({ channelId: channel }),
      (channel) =>
        readRefused({ spaceId: here.current.spaceId, channelId: channel }),
    ),
  );
  useEffect(() => {
    if (!target || !onScreen) return;
    let done = false;
    const run = () => {
      // Where the list is now, not as this render saw it: rows that
      // arrived since may have taken it off its end (MessageList).
      if (done || !hasAttention() || !readsNewest({ channelId })) return;
      const out = send(channelId, target);
      if (!out) return;
      done = true;
      void out.then((took) => {
        if (took) return;
        done = false;
        readGaveUp({ spaceId, channelId }, target);
      });
    };
    run();
    document.addEventListener("visibilitychange", run);
    window.addEventListener("focus", run);
    return () => {
      document.removeEventListener("visibilitychange", run);
      window.removeEventListener("focus", run);
    };
  }, [target, onScreen, channelId, spaceId, send]);

  useLeavesPlace(spaceId, channelId, undefined, onScreen, follows);
}
