import { useEffect, useRef } from "react";

// The conversation on screen, if one is: a channel or a direct message,
// or one thread in it. A notification for what is being read as it
// arrives says nothing (quiet.ts). Kept outside React so that whatever
// decides a notification's fate can ask without a component around it.

export type FocusedPlace = {
  serverId: string;
  channelId: string;
  threadRootId?: string;
  // Whether the screen shows this message, or will as it arrives, rather
  // than leaving it out of the reader's view. The channel screen's alone.
  reveals?: (messageId: string) => boolean;
};

let place: FocusedPlace | null = null;

export const focusedPlace = (): FocusedPlace | null => place;

const listeners = new Set<(place: FocusedPlace) => void>();

export function setFocusedPlace(next: FocusedPlace) {
  place = next;
  for (const listener of listeners) listener(next);
}

// Calls back as a place comes on screen (a thread's notifications are
// cleared then, NotificationsProvider.tsx), until the returned function is
// called.
export function onFocusedPlace(listener: (place: FocusedPlace) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// Clears the place only while it is still the caller's: the screen
// pushed over it may have set its own first.
export function clearFocusedPlace(mine: FocusedPlace) {
  if (place === mine) place = null;
}

// Says a channel screen, or a thread screen with its root, is the place
// on screen for as long as onScreen holds (focused, with the app in
// front). `reveals` answers from the screen's last render, so a scroll
// doesn't set the place again.
export function useFocusedPlace({ serverId, channelId, threadRootId, reveals }: FocusedPlace, onScreen: boolean) {
  const latest = useRef(reveals);
  latest.current = reveals;
  useEffect(() => {
    if (!onScreen) return;
    const mine = {
      serverId,
      channelId,
      threadRootId,
      reveals: (messageId: string) => !!latest.current?.(messageId),
    };
    setFocusedPlace(mine);
    return () => clearFocusedPlace(mine);
  }, [serverId, channelId, threadRootId, onScreen]);
}
