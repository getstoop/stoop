import { parseRecent, withRecent } from "@stoop/core/emoji";
import * as SecureStore from "expo-secure-store";

// The reactions this phone used recently on a server, newest first, for
// the picker's "Recently used" row: web's recentEmoji and rememberEmoji
// (web/src/api/emoji.ts) over the keychain, the app's one store so far
// (beside the theme and the server list), with the list's rules in
// core/emoji.ts. Kept per server, since a custom emoji (its token)
// belongs to one; forgetting the server forgets its list. A store that
// fails only means no recents, or a pick not remembered.

const key = (serverId: string) => `recentEmoji.${serverId}`;

export async function recentEmoji(serverId: string): Promise<string[]> {
  try {
    return parseRecent(await SecureStore.getItemAsync(key(serverId)));
  } catch {
    return [];
  }
}

export async function rememberEmoji(serverId: string, emoji: string): Promise<string[]> {
  const next = withRecent(await recentEmoji(serverId), emoji);
  try {
    await SecureStore.setItemAsync(key(serverId), JSON.stringify(next));
  } catch {
    // The picker just won't remember.
  }
  return next;
}

// A list left behind only costs its few bytes.
export async function forgetRecentEmoji(serverId: string): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(key(serverId));
  } catch {
    // Left in the keychain.
  }
}
