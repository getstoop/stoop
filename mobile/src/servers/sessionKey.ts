import type { SavedServer } from "../api/servers";

// A server's ID stays when someone else signs in to it, so what belongs to
// one session (its socket, the server's stack, a channel's log) is keyed on
// this.
export const sessionKey = (server: SavedServer) => `${server.id}/${server.session ?? 0}`;

// Whether a session is still its server's, among the servers saved now:
// not once the server was forgotten or signed in to again, perhaps by
// someone else, under the same ID.
export function sessionLives(servers: SavedServer[], server: SavedServer): boolean {
  const key = sessionKey(server);
  return servers.some((saved) => sessionKey(saved) === key);
}
