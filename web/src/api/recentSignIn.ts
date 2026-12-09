import { timestampDate } from "@bufbuild/protobuf/wkt";
import { useEffect, useState } from "react";
import type { Session } from "../gen/stoop/auth/v1/auth_pb";
import { useSessions } from "./queries";

// How long a sign-in counts as recent: the server's recentSignIn
// (internal/auth/reauth.go). The changes that could keep an account after
// its session is stolen need one, and confirming it's you (/confirm) is
// how to get one without signing out. The server is the judge; this only
// decides what the page offers.
export const RECENT_SIGN_IN_MS = 5 * 60 * 1000;

// When a session stops counting as a recent sign-in, in milliseconds; 0
// without one. The first session of the server's first account counts for
// longer (recentUntil, the server's firstSessionRecent), so first-run
// setup isn't interrupted.
export function recentSignInEnds(session: Session | undefined): number {
  if (!session?.createdAt) return 0;
  const usual = timestampDate(session.createdAt).getTime() + RECENT_SIGN_IN_MS;
  const longer = session.recentUntil
    ? timestampDate(session.recentUntil).getTime()
    : 0;
  return Math.max(usual, longer);
}

// Whether a section that needs a recent sign-in is waiting for one: it is
// then inert, so nothing in it can be clicked, typed into or tabbed to
// until the person confirms it's them (ConfirmBanner).
export function useWaitingToConfirm(): boolean {
  return useRecentSignIn() === false;
}

// Whether this session signed in recently enough for those changes;
// undefined until the sessions have loaded. It turns false by itself when
// the window closes.
export function useRecentSignIn(): boolean | undefined {
  const { data: sessions } = useSessions();
  const until = recentSignInEnds(sessions?.find((s) => s.current));
  // Rendered state, updated when the window closes. The delay is counted
  // from the clock when the deadline changes, never from the last render,
  // which may be long ago (a replacement session arriving later).
  const [recent, setRecent] = useState(() => until > Date.now());
  useEffect(() => {
    const left = until - Date.now();
    setRecent(left > 0);
    if (left <= 0) return;
    const timer = setTimeout(() => setRecent(false), left);
    return () => clearTimeout(timer);
  }, [until]);
  if (!sessions) return undefined;
  return recent;
}
