import { Code, ConnectError } from "@connectrpc/connect";
import type { MyEmail } from "@stoop/gen/stoop/auth/v1/auth_pb";
import { authClient } from "./clients";
import { errorText, unreached } from "./errors";
import { hostOf } from "./probe";
import { type SavedServer, sessionToken } from "./servers";

// Adding an email address to the account on a server, for the email step
// (src/email/EmailGated.tsx).

const TIMEOUT_MS = 10000;

export type EmailOutcome =
  // The account's addresses as the server now has them, when it says.
  | { state: "done"; email?: MyEmail }
  // As loadSignedInMe (api/me.ts): the session is over.
  | { state: "ended" }
  // The sign-in is too old for this (internal/auth/reauth.go).
  | { state: "confirm" }
  | { state: "failed"; message: string };

export function needsConfirming(err: unknown): boolean {
  return (
    err instanceof ConnectError &&
    err.code === Code.FailedPrecondition &&
    err.metadata.get("stoop-confirm") === "required"
  );
}

export function requestEmail(server: SavedServer, address: string): Promise<EmailOutcome> {
  return send(server, async (client) => (await client.requestEmailChange({ address }, { timeoutMs: TIMEOUT_MS })).email);
}

export function resendEmail(server: SavedServer): Promise<EmailOutcome> {
  return send(server, async (client) => {
    await client.resendEmailConfirmation({}, { timeoutMs: TIMEOUT_MS });
    return undefined;
  });
}

export function cancelEmail(server: SavedServer): Promise<EmailOutcome> {
  return send(server, async (client) => (await client.cancelEmailChange({}, { timeoutMs: TIMEOUT_MS })).email);
}

async function send(
  server: SavedServer,
  call: (client: ReturnType<typeof authClient>) => Promise<MyEmail | undefined>,
): Promise<EmailOutcome> {
  const token = await sessionToken(server.id).catch(() => null);
  if (!token) return { state: "ended" };
  try {
    return { state: "done", email: await call(authClient(server.origin, token)) };
  } catch (err) {
    if (err instanceof ConnectError && err.code === Code.Unauthenticated) return { state: "ended" };
    if (needsConfirming(err)) return { state: "confirm" };
    const message = unreached(err) && !saidByServer(err) ? unreachedText(server) : errorText(err);
    return { state: "failed", message };
  }
}

// What the step says when the server gave no answer.
export function unreachedText(server: { origin: string }): string {
  return `Couldn't reach ${hostOf(server.origin)}. Try again.`;
}

// The server's own Unavailable, with its words (mail is down), rather
// than one the transport made up for no answer, or a proxy's "HTTP 503".
function saidByServer(err: unknown): boolean {
  return (
    err instanceof ConnectError &&
    err.code === Code.Unavailable &&
    err.rawMessage !== "" &&
    !/^HTTP \d+$/.test(err.rawMessage)
  );
}
