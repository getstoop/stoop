import { useSyncExternalStore } from "react";

// The servers whose push registration last failed leaving this phone no
// working subscription there, as the subscriber says (subscriber.ts
// `failing`): each has a retry waiting. Empty until a check fails, so a
// first registration still under way is not a failure.

const failing = new Set<string>();
const listeners = new Set<() => void>();

export function setPushFailing(serverId: string, on: boolean) {
  if (failing.has(serverId) === on) return;
  if (on) failing.add(serverId);
  else failing.delete(serverId);
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const pushFailing = (): boolean => failing.size > 0;

export function usePushFailing(): boolean {
  return useSyncExternalStore(subscribe, pushFailing);
}

// Whether the Notifications screen says notifications aren't reaching
// this phone: never beside the notice that they are refused.
export function showsNotReaching(refused: boolean, failing: boolean): boolean {
  return !refused && failing;
}
