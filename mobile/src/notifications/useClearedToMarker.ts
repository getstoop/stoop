import { useEffect } from "react";
import { dismissNotifications } from "./dismiss";

// Clears a channel's notifications, or a thread's by its root, up to the
// reader's marker there (`readTo`) while its screen is on top with the app
// in front: as it comes there, and as the marker moves. The marker's own
// event clears them too (NotificationsProvider.tsx), but none comes for a
// place read on another device while this app was closed. Nothing while
// there is no marker: a place never read, or one not loaded yet.
export function useClearedToMarker(
  place: { serverId: string } & ({ channelId: string } | { threadRootId: string }),
  readTo: string,
  onScreen: boolean,
) {
  const { serverId } = place;
  const threadRootId = "threadRootId" in place ? place.threadRootId : undefined;
  const channelId = "channelId" in place ? place.channelId : "";
  useEffect(() => {
    if (!onScreen || !readTo) return;
    const read = threadRootId ? { threadRootId } : { channelId };
    void dismissNotifications({ serverId, ...read, upTo: readTo });
  }, [serverId, channelId, threadRootId, readTo, onScreen]);
}
