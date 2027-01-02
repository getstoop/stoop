import type { LinkedMessage } from "@stoop/core/shareLinks";
import { ChannelKind } from "@stoop/gen/stoop/chat/v1/channel_pb";
import { useRouter } from "expo-router";
import { useCallback, useRef } from "react";
import { useOpenPlace } from "../../hooks/useOpenPlace";
import { usePushOnce } from "../../hooks/usePushOnce";
import type { SavedServer } from "../../servers";
import { chatRoute } from "./chatRoute";
import { linkedPlace } from "./linkedPlace";
import { channelRoute, threadRoute } from "./routes";

// Goes to the message a link leads to, from its card (LinkedMessages) or
// its words (MessageBody), on a channel's or (`rootId`) a thread's
// screen: one this screen holds is gone to on it (`goTo`); one in the
// channel under a thread goes back to the channel, as a pin does; any
// other has its thread, or its channel or voice room, opened at it over
// this one, as a search result's is.
export function useOpenLinkedMessage(
  server: SavedServer,
  channelId: string,
  goTo: (messageId: string) => void,
  rootId?: string,
): (target: LinkedMessage, kind: ChannelKind) => void {
  const router = useRouter();
  const openPlace = useOpenPlace();
  const pushOnce = usePushOnce();
  // Counts the taps, so the same message tapped again is gone to again.
  const asks = useRef(0);
  return useCallback(
    (target, kind) => {
      const { spaceId, channelId: to, messageId, threadRootId } = target;
      const place = linkedPlace(target, { channelId, rootId });
      if (place === "here") {
        goTo(messageId);
        return;
      }
      pushOnce(() => {
        if (threadRootId) router.push(threadRoute(server.id, spaceId, to, threadRootId, messageId));
        else if (place === "under" && kind !== ChannelKind.VOICE) {
          router.dismissTo(channelRoute(server.id, spaceId, to, messageId, `${Date.now()}.${++asks.current}`));
        } else openPlace(chatRoute(server.id, spaceId, to, kind, messageId));
      });
    },
    [router, openPlace, pushOnce, server.id, channelId, rootId, goTo],
  );
}
