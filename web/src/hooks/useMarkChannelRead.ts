import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useChannelItems, useView } from "../api/channelLog";
import { useChannelRecord } from "../api/dms";
import { hasAttention } from "../api/notifications";
import {
  channelReadTarget,
  markChannelRead,
  type Reached,
  reachedAfter,
} from "../api/unreads";
import type { Message } from "../gen/stoop/chat/v1/message_pb";
import { useConnectionStore } from "../stores/connection";

// While a channel's timeline is on screen and the window has attention,
// move the server-side read marker to the channel's newest message once
// what the reader reached is past the marker (channelReadTarget): a page
// loaded, or the bottom of the list. Without a marker (a channel never
// opened) the window has to hold the newest message. Runs when the channel
// changes, when a page or a new message moves the window's end, when the
// list gets to the bottom, when the timeline comes back on screen, and when
// focus returns. A message that arrives out of view waits for the bottom. One
// that lands with the list at the bottom and attention is shown read as
// it arrives (api/ws.ts), and the server hears of it from here,
// the one place that speaks for the channel on screen: the record it left
// is read during the same render as the cache patch that re-ran this.
// `onScreen` is false while the page shows the channel without its
// timeline (a voice room's stage with its chat hidden or replaced) or a
// followed link's jump is still out, and then the channel is not being
// read (routes/Channel/beingRead.ts). `covered` is true while that is
// because the chat does not show; showing it is opening it.
export function useMarkChannelRead(
  spaceId: string,
  channelId: string,
  onScreen: boolean,
  covered: boolean,
) {
  const queryClient = useQueryClient();
  const { channel } = useChannelRecord(spaceId, channelId);
  const view = useView(channelId);
  const newestId = newestLoudId(useChannelItems(channelId));
  const atBottom = useConnectionStore((s) => s.atBottom);
  const setActiveChannel = useConnectionStore((s) => s.setActiveChannel);
  const [held, setReached] = useState<Reached | null>(null);
  const reached = reachedAfter(held, {
    channelId,
    view,
    newestId,
    atBottom,
    covered,
    lastMessageId: channel?.lastMessageId ?? "",
  });
  if (reached !== held) setReached(reached);
  const target = channel ? channelReadTarget(channel, reached) : "";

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

// The newest message that is not quiet, "" for none.
function newestLoudId(messages: Message[]): string {
  for (let index = messages.length - 1; index >= 0; index--) {
    if (!messages[index].quiet) return messages[index].id;
  }
  return "";
}
