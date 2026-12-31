import { useCallback, useEffect, useRef, useState } from "react";
import { loadSpaceEvents } from "../../api/events";
import { sessionToken } from "../../api/servers";
import { useServerEvents } from "../../realtime/RealtimeProvider";
import type { SavedServer } from "../../servers";
import { afterLoad } from "../Spaces/reloads";
import { useQuietReload } from "../Spaces/useQuietReload";
import { type EventsLoad, eventsFailure, eventsStaleAfter } from "./eventListRules";

// The Events screen's list, with the space and its channels: asked for on
// opening, and, while the screen is in front, on each socket event that
// may have changed it (eventListRules eventsStaleAfter: a card posted,
// answered, edited, cancelled or deleted, the space or its channels
// changed, Ready). Events come in bursts (a card and its line, several
// answers), so a moment's quiet goes before one reload; one owed while
// the screen was covered (a channel opened from it) is made once on
// coming back (Spaces/useQuietReload). `refresh` asks at once (a pull)
// and resolves once the answer has landed, to whether the server
// couldn't be reached. The latest request is the one
// that counts. A load that fails keeps the list already shown
// (Spaces/reloads afterLoad); `retry` starts over from the spinner.
// CredentialRevoked says the session has ended.
export function useEvents(server: SavedServer, spaceId: string) {
  const [load, setLoad] = useState<EventsLoad>({ state: "loading" });
  const latest = useRef(0);
  // Whether the latest request is still out.
  const pending = useRef(false);
  const { id: serverId, origin } = server;
  const ask = useCallback(async () => {
    const mine = ++latest.current;
    pending.current = true;
    const token = await sessionToken(serverId).catch(() => null);
    let next: EventsLoad;
    if (!token) {
      next = { state: "ended" };
    } else {
      try {
        next = { state: "ready", token, data: await loadSpaceEvents(origin, token, spaceId) };
      } catch (err) {
        next = { state: eventsFailure(err) };
      }
    }
    if (mine !== latest.current) return false;
    pending.current = false;
    setLoad((shown) => afterLoad(shown, next));
    return next.state === "failed";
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
    if (payload.case === "credentialRevoked") {
      latest.current++;
      pending.current = false;
      quiet.cancel();
      setLoad({ state: "ended" });
      return;
    }
    const held = load.state === "ready" ? load.data.cards : [];
    if (eventsStaleAfter(payload, spaceId, held, pending.current)) quiet.soon();
  });

  const retry = useCallback(() => {
    setLoad({ state: "loading" });
    void ask();
  }, [ask]);

  return { load, refresh: ask, retry };
}
