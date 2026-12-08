import { liveGoingCards } from "@stoop/core/eventList";
import type { Message } from "@stoop/gen/stoop/chat/v1/message_pb";
import { useCallback, useEffect, useRef, useState } from "react";
import { listSpaceEvents } from "../../api/events";
import { loadMe } from "../../api/me";
import { sessionToken } from "../../api/servers";
import { useMinuteClock } from "../../hooks/useMinuteClock";
import { useServerEvents } from "../../realtime/RealtimeProvider";
import type { SavedServer } from "../../servers";
import { sessionKey } from "../../servers/sessionKey";
import { eventsStaleAfter } from "../Events/eventListRules";
import { useQuietReload } from "./useQuietReload";

// Who the reader is on each session, asked once for the app's run, not
// with every space picked (the pane is mounted per space). One that
// failed is asked again next time.
const readers = new Map<string, Promise<string>>();
function readerOf(key: string, origin: string, token: string): Promise<string> {
  let held = readers.get(key);
  if (!held) {
    held = loadMe(origin, token).then((user) => user?.id ?? "");
    readers.set(key, held);
    held.catch(() => readers.delete(key));
  }
  return held;
}

// How many events in the space are happening now that the reader is
// going to: the count on the Events button under the space's name
// (SpaceActions, which holds this, so only its row draws again as the
// count changes). The space's events (`ListEvents`) are asked for as
// the row mounts, and on each `reload` (the pane's pull, and the app
// coming back, as the pane's own channels are); again, while the tab is
// in sight, a moment after a socket event that may have changed them
// (the Events screen's own rule, eventListRules eventsStaleAfter: a card
// posted, answered, edited, cancelled or deleted, the space or its
// channels changed, Ready), and once on coming back to the tab if one
// came while it was out of sight (useQuietReload). Which events are live
// is judged again on the minute clock (core/eventList liveGoingCards),
// so the count comes as an event starts and goes as it ends. A load
// that fails keeps the count shown; a server without events (it answers
// Unimplemented) never has one.
export function useLiveGoing(server: SavedServer, spaceId: string, reload: number): number {
  const [held, setHeld] = useState<{ cards: Message[]; me: string }>({ cards: [], me: "" });
  const latest = useRef(0);
  // Whether the latest request is still out.
  const pending = useRef(false);
  const { id: serverId, origin } = server;
  const session = sessionKey(server);
  const ask = useCallback(async () => {
    const mine = ++latest.current;
    pending.current = true;
    const token = await sessionToken(serverId).catch(() => null);
    try {
      if (!token) return;
      const [cards, me] = await Promise.all([
        listSpaceEvents(origin, token, spaceId),
        readerOf(session, origin, token),
      ]);
      if (mine === latest.current) setHeld({ cards, me });
    } catch {
      // Kept as shown: a pull, a return or the next event asks again.
    } finally {
      if (mine === latest.current) pending.current = false;
    }
  }, [serverId, origin, session, spaceId]);

  // On mounting, and again on each reload the pane asks for (`reload`
  // is only that signal).
  useEffect(() => {
    void ask();
    return () => {
      latest.current++;
      pending.current = false;
    };
  }, [ask, reload]);

  const quiet = useQuietReload(ask);
  useServerEvents(serverId, ({ payload }) => {
    if (eventsStaleAfter(payload, spaceId, held.cards, pending.current)) quiet.soon();
  });

  const now = useMinuteClock();
  return held.me ? liveGoingCards(held.cards, held.me, now).length : 0;
}
