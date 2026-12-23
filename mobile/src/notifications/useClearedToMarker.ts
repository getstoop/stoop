import { useEffect } from "react";
import { dismissNotifications } from "./dismiss";

// Clears a channel's notifications up to the reader's marker (`readTo`)
// while its screen is on top with the app in front: as it comes there,
// and as the marker moves. The marker's own event clears them too
// (NotificationsProvider.tsx), but none comes for a channel read on
// another device while this app was closed. Nothing while there is no
// marker: a channel never opened, or one whose header has not loaded.
export function useClearedToMarker(serverId: string, channelId: string, readTo: string, onScreen: boolean) {
  useEffect(() => {
    if (onScreen && readTo) void dismissNotifications({ serverId, channelId, upTo: readTo });
  }, [serverId, channelId, readTo, onScreen]);
}
