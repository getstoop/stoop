import { type ServerIdentity, serverIdentity } from "../api/identity";
import { type SavedServer, saveIdentity } from "../api/servers";

type Change = (apply: (list: SavedServer[]) => Promise<SavedServer[]>) => Promise<SavedServer[]>;

// The servers being asked now, by local ID. One at a time each: a socket
// that drops and reopens over and over says Ready each time, and a
// second request sent before the first has answered could land first and
// have the older answer saved over it. A Ready that comes while one is
// out is skipped; the next one asks again.
const asking = new Set<string>();

// Asks a saved server how it presents itself now (its name, icon and
// description) and keeps the answer, as a change to the list
// (serverList), so it lands on whatever a sign-in or a switch left
// meanwhile and never on a server forgotten since. Until this, a saved
// server kept the name it had when it was signed in to. Best effort: a
// server that doesn't answer, or a keychain that won't save, leaves what
// was kept, for the next time. Nothing is written when nothing changed.
export async function refreshIdentity(
  change: Change,
  server: Pick<SavedServer, "id" | "origin">,
  ask: (origin: string) => Promise<ServerIdentity> = serverIdentity,
): Promise<void> {
  if (asking.has(server.id)) return;
  asking.add(server.id);
  try {
    const identity = await ask(server.origin);
    await change((list) => saveIdentity(list, server.id, identity));
  } catch {
    // Kept as it was.
  } finally {
    asking.delete(server.id);
  }
}
