import { recentSignInEnds } from "@stoop/core/recentSignIn";
import { authClient } from "./clients";
import { type SavedServer, sessionToken } from "./servers";

// This phone's session on a server, from the account's sessions
// (AuthService.ListSessions), for the screens that need a recent sign-in
// (hooks/useRecentSignIn.ts).

const TIMEOUT_MS = 10000;

export type RecentWindow = {
  // When this session stops counting as a recent sign-in, in the server's
  // milliseconds (core/recentSignIn; 0 when it lists no current session).
  until: number;
  // How far the server's clock is ahead of this phone's, from the answer's
  // Date header; 0 without one. The window is the server's, so a phone
  // whose clock is wrong compares it with Date.now() + offset.
  offset: number;
};

// Null when the window can't be had (no session kept here, or no answer),
// and the server is left to say so when the person acts.
export async function loadRecentWindow(server: SavedServer): Promise<RecentWindow | null> {
  const token = await sessionToken(server.id).catch(() => null);
  if (!token) return null;
  try {
    let serverNow = Number.NaN;
    const { sessions } = await authClient(server.origin, token).listSessions(
      {},
      { timeoutMs: TIMEOUT_MS, onHeader: (headers) => (serverNow = Date.parse(headers.get("date") ?? "")) },
    );
    const offset = Number.isNaN(serverNow) ? 0 : serverNow - Date.now();
    return { until: recentSignInEnds(sessions.find((session) => session.current)), offset };
  } catch {
    return null;
  }
}
