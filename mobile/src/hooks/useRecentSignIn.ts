import { recentSignIn } from "@stoop/core/recentSignIn";
import { useEffect, useState } from "react";
import { loadRecentSignInEnds } from "../api/sessions";
import type { SavedServer } from "../servers";

// Whether this phone's session on a server signed in recently enough for
// the changes that need it (core/recentSignIn), as web's useRecentSignIn:
// "asking" until the server answers, "unknown" when it can't be had, and
// otherwise whether the window is open. It turns "old" by itself when the
// window closes. A new sign-in is a new session, whose screens mount
// afresh and ask again (servers/sessionKey).
export type RecentSignIn = "asking" | "recent" | "old" | "unknown";

export function useRecentSignIn(server: SavedServer): RecentSignIn {
  // When the window ends; undefined while asked, null when not had.
  const [until, setUntil] = useState<number | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    setUntil(undefined);
    loadRecentSignInEnds(server).then((ends) => live && setUntil(ends));
    return () => {
      live = false;
    };
  }, [server]);

  // Read from the clock on every render; a timer marks the window closed
  // when it ends, which holds even if it fires a little early.
  const [closedFor, setClosedFor] = useState<number | null>(null);
  useEffect(() => {
    if (until == null) return;
    const left = until - Date.now();
    if (left <= 0) return;
    const timer = setTimeout(() => setClosedFor(until), left);
    return () => clearTimeout(timer);
  }, [until]);

  if (until === undefined) return "asking";
  if (until === null) return "unknown";
  return recentSignIn(true, until, closedFor, Date.now()) ? "recent" : "old";
}
