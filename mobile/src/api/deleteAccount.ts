import { Code, ConnectError } from "@connectrpc/connect";
import { needsConfirming, unreachedText } from "./accountEmail";
import { authClient } from "./clients";
import { errorText, unreached } from "./errors";
import { type SavedServer, sessionToken } from "./servers";

// Deleting the signed-in account on a server (AuthService.DeleteAccount),
// for the Delete account screen (src/screens/DeleteAccount).

const TIMEOUT_MS = 10000;

export type DeleteOutcome =
  | { state: "done" }
  // As loadSignedInMe (api/me.ts): the session is over.
  | { state: "ended" }
  // The sign-in is too old for this (internal/auth/reauth.go), as at the
  // email step (api/accountEmail.ts).
  | { state: "confirm" }
  // In the server's words (the owner, the last admin), or no answer.
  | { state: "failed"; message: string };

export async function deleteAccount(server: SavedServer): Promise<DeleteOutcome> {
  const token = await sessionToken(server.id).catch(() => null);
  if (!token) return { state: "ended" };
  try {
    await authClient(server.origin, token).deleteAccount({}, { timeoutMs: TIMEOUT_MS });
    return { state: "done" };
  } catch (err) {
    if (err instanceof ConnectError && err.code === Code.Unauthenticated) return { state: "ended" };
    if (needsConfirming(err)) return { state: "confirm" };
    return { state: "failed", message: unreached(err) ? unreachedText(server) : errorText(err) };
  }
}
