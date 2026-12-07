import { useCallback, useEffect, useRef, useState } from "react";
import { sessionToken } from "../../api/servers";
import { loadOpenUserReports } from "../../api/userReports";
import { useServerEvents } from "../../realtime/RealtimeProvider";
import type { SavedServer } from "../../servers";
import { reportsFailure } from "../Reports/reportRules";
import { afterLoad } from "../Spaces/reloads";
import { type UserReportsLoad, userReportsStaleAfter } from "./userReportRules";

// The server's open cases about people, for a server admin: the Reports
// screen's list and the You tab's Reports count, each holding its own.
// Asked for when `enabled` (the reader is a server admin) and the screen
// comes to the front, and, while it is in front, on UserReportsChanged
// and Ready. `refresh` asks again and resolves once the answer has
// landed, with what it loaded. The latest request is the one that counts; a load that fails
// keeps the list already shown (Spaces/reloads afterLoad); `retry`
// starts over from the spinner. CredentialRevoked says the session has
// ended.
export function useUserReports(server: SavedServer, enabled: boolean, focused: boolean) {
  const [load, setLoad] = useState<UserReportsLoad>({ state: "loading" });
  const latest = useRef(0);
  const { id: serverId, origin } = server;
  // Resolves with what this ask loaded, even when a later one supersedes it.
  const ask = useCallback(async (): Promise<UserReportsLoad> => {
    const mine = ++latest.current;
    const token = await sessionToken(serverId).catch(() => null);
    let next: UserReportsLoad;
    if (!token) {
      next = { state: "ended" };
    } else {
      try {
        next = { state: "ready", token, reports: await loadOpenUserReports(origin, token) };
      } catch (err) {
        next = { state: reportsFailure(err) };
      }
    }
    if (mine === latest.current) setLoad((shown) => afterLoad(shown, next));
    return next;
  }, [serverId, origin]);

  useEffect(() => {
    if (enabled && focused) void ask();
    return () => {
      latest.current++;
    };
  }, [enabled, focused, ask]);

  useServerEvents(serverId, ({ payload }) => {
    if (payload.case === "credentialRevoked") {
      latest.current++;
      setLoad({ state: "ended" });
      return;
    }
    if (enabled && focused && userReportsStaleAfter(payload)) void ask();
  });

  const retry = useCallback(() => {
    setLoad({ state: "loading" });
    void ask();
  }, [ask]);

  return { load, refresh: ask, retry };
}
