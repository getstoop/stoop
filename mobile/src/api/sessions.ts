import { recentSignInEnds } from "@stoop/core/recentSignIn";
import { authClient } from "./clients";
import { type SavedServer, sessionToken } from "./servers";

// This phone's session on a server, from the account's sessions
// (AuthService.ListSessions), for the screens that need a recent sign-in
// (hooks/useRecentSignIn.ts).

const TIMEOUT_MS = 10000;

// When this session stops counting as a recent sign-in, in milliseconds
// (core/recentSignIn; 0 when the server lists no current session); null
// when it can't be had (no session kept here, or no answer), and the
// server is left to say so when the person acts.
export async function loadRecentSignInEnds(server: SavedServer): Promise<number | null> {
  const token = await sessionToken(server.id).catch(() => null);
  if (!token) return null;
  try {
    const { sessions } = await authClient(server.origin, token).listSessions({}, { timeoutMs: TIMEOUT_MS });
    return recentSignInEnds(sessions.find((s) => s.current));
  } catch {
    return null;
  }
}
