import { useCallback, useEffect, useRef, useState } from "react";
import { loadOpenReports } from "../../api/reports";
import { sessionToken } from "../../api/servers";
import { useServerEvents } from "../../realtime/RealtimeProvider";
import type { SavedServer } from "../../servers";
import { afterLoad } from "../Spaces/reloads";
import { type ReportsLoad, reportsFailure, reportsStaleAfter } from "./reportRules";

// The Reports screen's list, with the space and its channels: asked for
// on opening, again whenever the screen comes back to the front (back
// from a channel opened from a case), and, while it is in front, on each
// event that may have changed it (reportRules reportsStaleAfter:
// ReportsChanged above all; while a request is out, any edit in the
// space). `refresh` asks again, after the moderator's
// own action and on a pull, and resolves once the answer has landed.
// The latest request is the one that counts; an answer to an earlier
// one is dropped. A load that fails keeps the list already shown, as the
// Spaces tab's reloads do (Spaces/reloads afterLoad); `retry` starts over
// from the spinner. CredentialRevoked says the session has ended.
export function useReports(server: SavedServer, spaceId: string, focused: boolean) {
  const [load, setLoad] = useState<ReportsLoad>({ state: "loading" });
  const latest = useRef(0);
  // Whether the latest request is still out.
  const pending = useRef(false);
  const { id: serverId, origin } = server;
  const ask = useCallback(async () => {
    const mine = ++latest.current;
    pending.current = true;
    const token = await sessionToken(serverId).catch(() => null);
    let next: ReportsLoad;
    if (!token) {
      next = { state: "ended" };
    } else {
      try {
        next = { state: "ready", token, data: await loadOpenReports(origin, token, spaceId) };
      } catch (err) {
        next = { state: reportsFailure(err) };
      }
    }
    if (mine !== latest.current) return;
    pending.current = false;
    setLoad((shown) => afterLoad(shown, next));
  }, [serverId, origin, spaceId]);

  useEffect(() => {
    if (focused) void ask();
    return () => {
      latest.current++;
      pending.current = false;
    };
  }, [focused, ask]);

  useServerEvents(serverId, ({ payload }) => {
    if (payload.case === "credentialRevoked") {
      latest.current++;
      pending.current = false;
      setLoad({ state: "ended" });
      return;
    }
    const held = load.state === "ready" ? load.data.reports : [];
    if (focused && reportsStaleAfter(payload, spaceId, held, pending.current)) void ask();
  });

  const retry = useCallback(() => {
    setLoad({ state: "loading" });
    void ask();
  }, [ask]);

  return { load, refresh: ask, retry };
}
