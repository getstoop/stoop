import { useEffect, useState } from "react";
import { recentSignIn, recentSignInEnds } from "../core/recentSignIn";
import { useServerClockOffset, useSessions } from "./queries";

// Whether a section that needs a recent sign-in is waiting for one: it is
// then inert, so nothing in it can be clicked, typed into or tabbed to
// until the person confirms it's them (ConfirmBanner).
export function useWaitingToConfirm(): boolean {
  return useRecentSignIn() === false;
}

// Whether this session signed in recently enough (core/recentSignIn) for
// the changes that could keep an account after its session is stolen;
// confirming it's you (/confirm) is how to get one without signing out.
// Undefined until the sessions have loaded. It turns false by itself when
// the window closes.
export function useRecentSignIn(): boolean | undefined {
  const { data: sessions } = useSessions();
  // The window is in the server's time; this browser's clock may be off.
  const offset = useServerClockOffset();
  const until = recentSignInEnds(sessions?.find((s) => s.current));
  // Read from the clock on every render, so the first render after the
  // sessions land already says so. A timer marks the window closed when
  // it ends, which holds even if it fires a little early.
  const [closedFor, setClosedFor] = useState<number | null>(null);
  useEffect(() => {
    const left = until - (Date.now() + offset);
    if (left <= 0) return;
    const timer = setTimeout(() => setClosedFor(until), left);
    return () => clearTimeout(timer);
  }, [until, offset]);
  return recentSignIn(!!sessions, until, closedFor, Date.now() + offset);
}
