import { Code, ConnectError } from "@connectrpc/connect";
import type { InstanceAdmin } from "@stoop/gen/stoop/instance/v1/user_pb";
import { instanceClient } from "./clients";
import { loadMe } from "./me";
import { type SavedServer, sessionToken } from "./servers";

// The people who run a saved server (ListInstanceAdmins), for Server
// info: the owner first, then by name, as the server lists them. The
// server tells only a signed-in caller, so it is asked with that
// server's own session, whichever server the app is on. Who is reading
// comes with it, for the row that is their own, and the session that
// asked, for the avatars and for opening a conversation.

const TIMEOUT_MS = 10000;

export type AdminsView =
  | { state: "ready"; token: string; readerId: string; admins: InstanceAdmin[] }
  // As the You tab's server list (servers/useWaiting): only no session
  // kept here, or the server saying it is over, counts as signed out.
  | { state: "ended" }
  // The server didn't answer, or the keychain wouldn't give up the token.
  | { state: "failed" };

export async function loadAdmins(server: Pick<SavedServer, "id" | "origin">): Promise<AdminsView> {
  try {
    const token = await sessionToken(server.id);
    if (!token) return { state: "ended" };
    const [{ admins }, me] = await Promise.all([
      instanceClient(server.origin, token).listInstanceAdmins({}, { timeoutMs: TIMEOUT_MS }),
      loadMe(server.origin, token),
    ]);
    if (!me) return { state: "failed" };
    return { state: "ready", token, readerId: me.id, admins };
  } catch (err) {
    return err instanceof ConnectError && err.code === Code.Unauthenticated ? { state: "ended" } : { state: "failed" };
  }
}
