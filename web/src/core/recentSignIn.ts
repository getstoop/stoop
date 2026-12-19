import { timestampDate } from "@bufbuild/protobuf/wkt";
import type { Session } from "../gen/stoop/auth/v1/auth_pb";

// Whether a sign-in is recent enough for the changes that could keep an
// account after its session is stolen, shared by the web page
// (web/src/api/recentSignIn.ts) and the mobile app
// (mobile/src/hooks/useRecentSignIn.ts) so the two cannot drift. The
// server is the judge; this only decides what a screen offers.

// How long a sign-in counts as recent: the server's recentSignIn
// (internal/auth/reauth.go).
export const RECENT_SIGN_IN_MS = 30 * 60 * 1000;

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

// A hook's answer: undefined while the sessions load; otherwise whether
// the window that ends at `until` is still open, and not already marked
// closed by the hook's timer (`closedFor`).
export function recentSignIn(
  loaded: boolean,
  until: number,
  closedFor: number | null,
  now: number,
): boolean | undefined {
  if (!loaded) return undefined;
  return closedFor !== until && until > now;
}
