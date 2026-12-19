import { useEffect, useRef, useState } from "react";
import { loadRecentWindow, type RecentWindow } from "../api/sessions";
import type { SavedServer } from "../servers";
import { sessionKey } from "../servers/sessionKey";
import { type RecentSignIn, recentState } from "./recentState";

// Whether this phone's session on a server signed in recently enough for
// the changes that need it (core/recentSignIn), as web's useRecentSignIn,
// judged on the server's clock (api/sessions offset). It turns "old" by
// itself when the window closes. A new sign-in is a new session, whose
// screens mount afresh and ask again (servers/sessionKey).
export function useRecentSignIn(server: SavedServer): RecentSignIn {
  // Undefined while asked, null when not had.
  const [held, setHeld] = useState<RecentWindow | null | undefined>(undefined);
  // Asked again for a new session, not for a new name or icon.
  const latest = useRef(server);
  latest.current = server;
  const key = sessionKey(server);
  useEffect(() => {
    let live = true;
    setHeld(undefined);
    loadRecentWindow(latest.current).then((had) => live && setHeld(had));
    return () => {
      live = false;
    };
  }, [key]);

  // Read from the clock on every render; a timer marks the window closed
  // when it ends, which holds even if it fires a little early.
  const [closedFor, setClosedFor] = useState<number | null>(null);
  useEffect(() => {
    if (!held) return;
    const left = held.until - (Date.now() + held.offset);
    if (left <= 0) return;
    const timer = setTimeout(() => setClosedFor(held.until), left);
    return () => clearTimeout(timer);
  }, [held]);

  return recentState(held, closedFor, Date.now());
}
