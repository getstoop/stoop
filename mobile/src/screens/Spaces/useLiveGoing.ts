import { liveGoingCards } from "@stoop/core/eventList";
import type { Message } from "@stoop/gen/stoop/chat/v1/message_pb";
import { useCallback, useEffect, useRef, useState } from "react";
import { listSpaceEvents } from "../../api/events";
import { loadMe } from "../../api/me";
import { sessionToken } from "../../api/servers";
import { useMinuteClock } from "../../hooks/useMinuteClock";
import { useServerEvents } from "../../realtime/RealtimeProvider";
import type { SavedServer } from "../../servers";
import { eventsStaleAfter } from "../Events/eventListRules";
import { useQuietReload } from "./useQuietReload";

// How many events in the space are happening now that the reader is
// going to: the count on the Events button under the space's name
// (SpaceActions). The space's events (`ListEvents`) are asked for with
// the pane, and the reader once (GetMe); again, while the tab is in
// sight, a moment after a socket event that may have changed them (the
// Events screen's own rule, eventListRules eventsStaleAfter: a card
// posted, answered, edited, cancelled or deleted, the space or its
// channels changed, Ready), and once on coming back to the tab if one
// came while it was out of sight (useQuietReload). Which events are live
// is judged again on the minute clock (core/eventList liveGoingCards),
// so the count comes as an event starts and goes as it ends. A load
// that fails keeps the count shown; a server without events (it answers
// Unimplemented) never has one.
export function useLiveGoing(server: SavedServer, spaceId: string): number {
  const [cards, setCards] = useState<Message[]>([]);
  const me = useRef("");
  const latest = useRef(0);
  // Whether the latest request is still out.
  const pending = useRef(false);
  const { id: serverId, origin } = server;
  const ask = useCallback(async () => {
    const mine = ++latest.current;
    pending.current = true;
    const token = await sessionToken(serverId).catch(() => null);
    try {
      if (!token) return;
      const [listed, user] = await Promise.all([
        listSpaceEvents(origin, token, spaceId),
        me.current ? undefined : loadMe(origin, token),
      ]);
      if (user) me.current = user.id;
      if (mine === latest.current) setCards(listed);
    } catch {
      // Kept as shown: the next event or return asks again.
    } finally {
      if (mine === latest.current) pending.current = false;
    }
  }, [serverId, origin, spaceId]);

  useEffect(() => {
    void ask();
    return () => {
      latest.current++;
      pending.current = false;
    };
  }, [ask]);

  const quiet = useQuietReload(ask);
  useServerEvents(serverId, ({ payload }) => {
    if (eventsStaleAfter(payload, spaceId, cards, pending.current)) quiet.soon();
  });

  const now = useMinuteClock();
  return me.current ? liveGoingCards(cards, me.current, now).length : 0;
}
