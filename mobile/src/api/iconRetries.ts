// When to ask again for a server's icon that wouldn't load. A tile
// (components/ServerTile) that failed keeps its letter, and some tiles
// stay mounted for as long as the app runs (the server chip), so an icon
// that failed while the server was out of reach would never come back.
// Each time a server's socket says Ready, the server is in reach again
// (servers/RefreshIdentities), its count here goes up, and a tile whose
// failure was at an earlier count tries once more. By origin, which is
// all a tile knows of its server.

const attempts = new Map<string, number>();
const listeners = new Set<() => void>();

export function iconAttempt(origin: string): number {
  return attempts.get(origin) ?? 0;
}

export function retryIcons(origin: string): void {
  attempts.set(origin, iconAttempt(origin) + 1);
  for (const listener of [...listeners]) listener();
}

export function subscribeIconRetries(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
