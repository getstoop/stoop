import { Code, ConnectError } from "@connectrpc/connect";
import { TERMS_VERSION } from "@stoop/core/terms";
import { authClient } from "./clients";
import { errorText, unreached } from "./errors";
import { hostOf } from "./probe";
import { type SavedServer, sessionToken } from "./servers";

// Recording on a server that its account accepts the terms of use this
// app bundles (web/src/core/terms.ts), for the terms gate
// (src/terms/TermsGated.tsx).

const TIMEOUT_MS = 10000;

export type AcceptOutcome =
  | { state: "accepted" }
  // As loadSignedInMe (api/me.ts): no session kept here, or the server
  // says it is over. Nothing was recorded.
  | { state: "ended" }
  // With the line to show.
  | { state: "failed"; message: string };

export async function acceptTerms(server: SavedServer): Promise<AcceptOutcome> {
  const token = await sessionToken(server.id).catch(() => null);
  if (!token) return { state: "ended" };
  try {
    await authClient(server.origin, token).acceptTerms({ version: TERMS_VERSION }, { timeoutMs: TIMEOUT_MS });
    return { state: "accepted" };
  } catch (err) {
    if (err instanceof ConnectError && err.code === Code.Unauthenticated) return { state: "ended" };
    // The transport's words for a server out of reach say nothing to a
    // person; a refusal is said in the server's own.
    const message = unreached(err) ? `Couldn't reach ${hostOf(server.origin)}. Try again.` : errorText(err);
    return { state: "failed", message };
  }
}
