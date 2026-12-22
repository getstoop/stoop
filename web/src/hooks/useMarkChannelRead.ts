import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useBlockedLoaded } from "../api/blocks";
import {
  readsNewest,
  useAtEnd,
  useChannelItems,
  useView,
} from "../api/channelLog";
import {
  readFailed,
  readSent,
  releaseUnsent,
  useChannelRecord,
} from "../api/dms";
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
// for this read (api/dms.ts holdCount), and a ChannelRead reaching it
// lets it go. So a read that fails for good, or a page leaving the
// conversation with no read sent for it, lets it go itself, and the
// count then counts what is still unread; a reader who scrolls up before
// the read went out falls to the hold's time limit.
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
      (channel, id) => {
        if (here.current.spaceId === "") readSent(channel, undefined, id);
        return markChannelRead(queryClient, here.current.spaceId, channel, id);
      },
      (channel) =>
        here.current.channelId === channel &&
        here.current.onScreen &&
        hasAttention() &&
        readsNewest({ channelId: channel }),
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
        if (spaceId === "")
          readFailed(queryClient, channelId, undefined, target);
      });
    };
    run();
    document.addEventListener("visibilitychange", run);
    window.addEventListener("focus", run);
    return () => {
      document.removeEventListener("visibilitychange", run);
      window.removeEventListener("focus", run);
    };
  }, [target, onScreen, channelId, spaceId, queryClient, send]);

  // Leaving the conversation, or its timeline leaving the screen, lets go
  // of a held count no read sent covers (api/dms.ts releaseUnsent). Not
  // the read target going: a tall arrival takes the list off its end
  // until the follow scroll lands, with the read still to come.
  useEffect(() => {
    if (!onScreen || spaceId !== "") return;
    return () => releaseUnsent(queryClient, channelId);
  }, [channelId, onScreen, spaceId, queryClient]);
}
