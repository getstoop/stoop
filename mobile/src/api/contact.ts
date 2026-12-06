import { Code, ConnectError } from "@connectrpc/connect";
import { type ServerContact, serverContact } from "@stoop/core/serverContact";
import { instanceClient } from "./clients";
import { type SavedServer, sessionToken } from "./servers";

// How to reach whoever runs a saved server (GetInstanceContact), for
// Server info. The server tells only a signed-in caller, so it is asked
// with that server's own session, whichever server the app is on.

const TIMEOUT_MS = 10000;

export type ContactView =
  // Null when the server has no contact set.
  | { state: "ready"; contact: ServerContact | null }
  // As the You tab's server list (servers/useWaiting): only no session
  // kept here, or the server saying it is over, counts as signed out.
  | { state: "ended" }
  // The server didn't answer, or the keychain wouldn't give up the token.
  | { state: "failed" };

export async function loadContact(server: Pick<SavedServer, "id" | "origin">): Promise<ContactView> {
  try {
    const token = await sessionToken(server.id);
    if (!token) return { state: "ended" };
    const { contact } = await instanceClient(server.origin, token).getInstanceContact({}, { timeoutMs: TIMEOUT_MS });
    return { state: "ready", contact: serverContact(contact) };
  } catch (err) {
    return err instanceof ConnectError && err.code === Code.Unauthenticated ? { state: "ended" } : { state: "failed" };
  }
}
