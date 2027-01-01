// Answers asked of each signed-in server one by one and held outside
// React, so that every row wanting the same one shares a request: what
// the cards under links to messages are drawn from
// (LinkedMessagesProvider).
//
// - An answer is asked for when something first watches it, and kept
//   after nothing does, for a row scrolled away and back.
// - One that may be stale is asked for again while watched, the old one
//   showing meanwhile, and let go of otherwise. One for something that
//   is gone is never shown again: it is dropped before that.
// - Only the latest request for an answer counts. One that fails leaves
//   what was held; with nothing held, the next watcher asks again.

export type Copies<Ask, Value> = {
  // Listens to one answer. The function returned stops.
  watch: (serverId: string, ask: Ask, listener: () => void) => () => void;
  // The answer, undefined until it is in.
  get: (serverId: string, ask: Ask) => Value | undefined;
  // The answers that may be stale, by what was asked and what is held.
  refresh: (serverId: string, stale: (ask: Ask, value: Value | undefined) => boolean) => void;
  // The answers about something deleted, or no longer the reader's to see.
  drop: (serverId: string, gone: (ask: Ask, value: Value | undefined) => boolean) => void;
  // A server's session is gone.
  forget: (serverId: string) => void;
};

type Copy<Ask, Value> = {
  ask: Ask;
  value: Value | undefined;
  // The request out, if one is.
  asking: object | null;
  listeners: Set<() => void>;
};

export function copies<Ask, Value>(
  load: (serverId: string, ask: Ask) => Promise<Value>,
  keyOf: (ask: Ask) => string,
): Copies<Ask, Value> {
  const servers = new Map<string, Map<string, Copy<Ask, Value>>>();

  const request = async (serverId: string, copy: Copy<Ask, Value>) => {
    const mine = {};
    copy.asking = mine;
    try {
      const value = await load(serverId, copy.ask);
      if (copy.asking !== mine) return;
      copy.value = value;
      for (const listener of copy.listeners) listener();
    } catch {
      // What was held stays.
    } finally {
      if (copy.asking === mine) copy.asking = null;
    }
  };

  const clear = (copy: Copy<Ask, Value>) => {
    copy.asking = null;
    copy.value = undefined;
    for (const listener of copy.listeners) listener();
  };

  return {
    watch: (serverId, ask, listener) => {
      const held = servers.get(serverId) ?? new Map<string, Copy<Ask, Value>>();
      servers.set(serverId, held);
      const key = keyOf(ask);
      const copy = held.get(key) ?? { ask, value: undefined, asking: null, listeners: new Set() };
      held.set(key, copy);
      copy.listeners.add(listener);
      if (copy.value === undefined && !copy.asking) void request(serverId, copy);
      return () => {
        copy.listeners.delete(listener);
      };
    },
    get: (serverId, ask) => servers.get(serverId)?.get(keyOf(ask))?.value,
    refresh: (serverId, stale) => {
      const held = servers.get(serverId);
      for (const [key, copy] of held ?? []) {
        if (!stale(copy.ask, copy.value)) continue;
        if (copy.listeners.size > 0) void request(serverId, copy);
        else held?.delete(key);
      }
    },
    drop: (serverId, gone) => {
      const held = servers.get(serverId);
      for (const [key, copy] of held ?? []) {
        if (!gone(copy.ask, copy.value)) continue;
        clear(copy);
        if (copy.listeners.size > 0) void request(serverId, copy);
        else held?.delete(key);
      }
    },
    forget: (serverId) => {
      const held = servers.get(serverId);
      for (const [key, copy] of held ?? []) {
        clear(copy);
        if (copy.listeners.size === 0) held?.delete(key);
      }
    },
  };
}
