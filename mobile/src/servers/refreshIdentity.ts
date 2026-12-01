import { type ServerIdentity, serverIdentity } from "../api/identity";
import { type SavedServer, saveIdentity } from "../api/servers";

type Change = (apply: (list: SavedServer[]) => Promise<SavedServer[]>) => Promise<SavedServer[]>;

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
  try {
    const identity = await ask(server.origin);
    await change((list) => saveIdentity(list, server.id, identity));
  } catch {
    // Kept as it was.
  }
}
