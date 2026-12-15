import * as SecureStore from "expo-secure-store";
import { forgetRecentEmoji } from "./emoji";
import type { ServerIdentity } from "./identity";

// The servers this phone is signed in to, and each one's session token.
// Both live in the keychain (Android: the keystore): the token because it
// is a credential, the list because there is no other store yet and it is
// small. Nothing leaves this device-only class, so a backup restored to
// another phone comes back signed out rather than carrying sessions over.

export type SavedServer = {
  // A short local ID, made when the server is first saved and used in the
  // app's own URLs (/s/<id>). It never changes for that origin.
  id: string;
  origin: string;
  name: string;
  // The server's icon and the line about it, as it last gave them (""
  // when it has none), kept beside the name so a tile can draw before
  // the server is asked again. All three are refreshed as the app
  // connects to the server (servers/refreshIdentity). Missing from a list
  // saved before they were added: the tile shows the letter until then.
  iconFileId?: string;
  description?: string;
  // Counts the sign-ins kept under this ID, each of which may be another
  // account's. What belongs to one session is keyed on it (the socket, the
  // server's stack, a channel's log), so none of it outlives that session.
  // Missing from a list saved before it was added.
  session?: number;
};

const LIST_KEY = "servers";
const tokenKey = (id: string) => `session.${id}`;
const OPTIONS = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

// Most recently signed in to or switched to first. Rejects when the
// keychain refuses the read, which says nothing about what the list holds.
// A stored value that can't be understood is empty instead: the read
// worked, so trying again would only get the same bytes, and they hold no
// server to keep.
export async function loadServers(): Promise<SavedServer[]> {
  const raw = await SecureStore.getItemAsync(LIST_KEY, OPTIONS);
  if (!raw) return [];
  try {
    const list = JSON.parse(raw) as SavedServer[];
    return Array.isArray(list) ? list.filter((s) => s.id && s.origin) : [];
  } catch {
    return [];
  }
}

export function sessionToken(id: string): Promise<string | null> {
  return SecureStore.getItemAsync(tokenKey(id), OPTIONS);
}

// Keeps a new session for origin, under the ID the server already has
// here or a new one, and moves it to the front. Returns the new list.
// `previous` is the token this one replaces, if any. The socket follows the
// list but reads the token, so a list that won't save must not leave the new
// token behind: the sign-in has failed, and the next reconnect would quietly
// become that account under screens still on the old one. So the previous
// token goes back, as far as the keychain allows, before the failure is passed on.
export async function saveSignIn(
  servers: SavedServer[],
  origin: string,
  identity: ServerIdentity,
  token: string,
  previous: string | null,
): Promise<SavedServer[]> {
  const known = servers.find((s) => s.origin === origin);
  const server: SavedServer = {
    id: known?.id ?? newId(servers),
    origin,
    name: identity.name,
    iconFileId: identity.iconFileId,
    description: identity.description,
    session: (known?.session ?? 0) + 1,
  };
  await SecureStore.setItemAsync(tokenKey(server.id), token, OPTIONS);
  const list = [server, ...servers.filter((s) => s.id !== server.id)];
  try {
    await SecureStore.setItemAsync(LIST_KEY, JSON.stringify(list), OPTIONS);
  } catch (err) {
    const putBack = previous
      ? SecureStore.setItemAsync(tokenKey(server.id), previous, OPTIONS)
      : SecureStore.deleteItemAsync(tokenKey(server.id), OPTIONS);
    await putBack.catch(() => {});
    throw err;
  }
  return list;
}

// Keeps how a saved server presents itself now, in its place in the
// list. Returns the list it was given, with nothing written, when the
// server is no longer saved or nothing has changed, which is nearly
// every time it is asked.
export async function saveIdentity(
  servers: SavedServer[],
  id: string,
  identity: ServerIdentity,
): Promise<SavedServer[]> {
  const server = servers.find((s) => s.id === id);
  if (!server) return servers;
  if (
    server.name === identity.name &&
    (server.iconFileId ?? "") === identity.iconFileId &&
    (server.description ?? "") === identity.description
  ) {
    return servers;
  }
  const { name, iconFileId, description } = identity;
  const list = servers.map((s) => (s.id === id ? { ...s, name, iconFileId, description } : s));
  await SecureStore.setItemAsync(LIST_KEY, JSON.stringify(list), OPTIONS);
  return list;
}

// Moves a server to the front, so the app opens on it next. Returns the
// new list.
export async function moveToFront(servers: SavedServer[], id: string): Promise<SavedServer[]> {
  const server = servers.find((s) => s.id === id);
  if (!server) return servers;
  const list = [server, ...servers.filter((s) => s.id !== id)];
  await SecureStore.setItemAsync(LIST_KEY, JSON.stringify(list), OPTIONS);
  return list;
}

// Forgets a server, its session and the emoji it used recently. Returns
// the new list.
export async function forgetServer(servers: SavedServer[], id: string): Promise<SavedServer[]> {
  await SecureStore.deleteItemAsync(tokenKey(id), OPTIONS);
  const list = servers.filter((s) => s.id !== id);
  await SecureStore.setItemAsync(LIST_KEY, JSON.stringify(list), OPTIONS);
  await forgetRecentEmoji(id);
  return list;
}

// Six base-36 characters: short in a URL, and a clash among a handful of
// servers is checked for rather than left to chance.
function newId(servers: SavedServer[]): string {
  for (;;) {
    const id = Math.random().toString(36).slice(2, 8);
    if (id.length === 6 && !servers.some((s) => s.id === id)) return id;
  }
}
