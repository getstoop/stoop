import { type CustomEmojiIndex, indexCustomEmoji } from "@stoop/core/customEmoji";
import type { CustomEmoji } from "@stoop/gen/stoop/chat/v1/emoji_pb";

// Each signed-in server's custom emoji, held outside React so every
// message, chip and picker reads one copy (CustomEmojiProvider asks for
// it). A load that fails keeps what was held; only the latest load asked
// of a server counts, so an older answer never replaces a newer one.

// One server's list as it is held now. The same object until it changes.
export type CustomEmojiSet = {
  // The emoji by name, as the server lists them; empty until loaded.
  list: readonly CustomEmoji[];
  // The list by ID, or null until it has loaded once: nothing is judged
  // removed before then (core/customEmoji shownReactions, shownRecent).
  index: CustomEmojiIndex | null;
  // The list has never loaded and the latest try failed.
  failed: boolean;
};

export type CustomEmojiStore = {
  subscribe: (listener: () => void) => () => void;
  get: (serverId: string) => CustomEmojiSet;
  // Asks the server for its list. Settles once the answer is in, taken
  // or not; never rejects.
  load: (serverId: string) => Promise<void>;
  // A server's session is gone.
  forget: (serverId: string) => void;
};

const NOT_LOADED: CustomEmojiSet = { list: [], index: null, failed: false };

export function customEmojiStore(list: (serverId: string) => Promise<CustomEmoji[]>): CustomEmojiStore {
  const sets = new Map<string, CustomEmojiSet>();
  // By server: the latest load asked of it.
  const latest = new Map<string, number>();
  let asks = 0;
  const listeners = new Set<() => void>();

  const get = (serverId: string) => sets.get(serverId) ?? NOT_LOADED;
  const set = (serverId: string, next: CustomEmojiSet) => {
    sets.set(serverId, next);
    for (const listener of listeners) listener();
  };

  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    get,
    load: async (serverId) => {
      const mine = ++asks;
      latest.set(serverId, mine);
      try {
        const emoji = await list(serverId);
        if (latest.get(serverId) === mine) set(serverId, { list: emoji, index: indexCustomEmoji(emoji), failed: false });
      } catch {
        const held = get(serverId);
        if (latest.get(serverId) === mine && !held.index && !held.failed) set(serverId, { ...held, failed: true });
      }
    },
    forget: (serverId) => {
      latest.set(serverId, ++asks);
      if (!sets.delete(serverId)) return;
      for (const listener of listeners) listener();
    },
  };
}
