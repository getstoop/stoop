import { createContext, type ReactNode, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { loadCustomEmoji } from "../api/customEmoji";
import { sessionToken } from "../api/servers";
import { useServerEvents } from "../realtime/RealtimeProvider";
import { type SavedServer, useServers } from "../servers";
import { sessionKey } from "../servers/sessionKey";
import { type CustomEmojiSet, type CustomEmojiStore, customEmojiStore } from "./store";

// Each signed-in server's custom emoji, at the root of the app inside
// the realtime provider (store.ts), as web's one query is
// (web/src/api/customEmoji.ts): fetched once per session and kept, and
// asked for again on custom_emoji_changed, on the reader's own
// member_role_changed, and on every Ready after the first, which
// follows a reconnect. A screen reads a server's list with
// useCustomEmoji.

const CustomEmojiContext = createContext<CustomEmojiStore | null>(null);

export default function CustomEmojiProvider({ children }: { children: ReactNode }) {
  const { servers } = useServers();
  // The servers saved now, for a load to find its server's address.
  const savedNow = useRef(servers);
  savedNow.current = servers;
  const [store] = useState(() =>
    customEmojiStore(async (serverId) => {
      const server = savedNow.current.find((saved) => saved.id === serverId);
      const token = server && (await sessionToken(serverId));
      if (!server || !token) throw new Error("Signed out.");
      return loadCustomEmoji(server.origin, token);
    }),
  );

  return (
    <CustomEmojiContext.Provider value={store}>
      {servers.map((server) => (
        <ServerCustomEmoji key={sessionKey(server)} server={server} store={store} />
      ))}
      {children}
    </CustomEmojiContext.Provider>
  );
}

// One session's list: asked for as it mounts. It unmounts when the
// server is forgotten or signed in to again, perhaps as someone else,
// and what was held goes with it. The socket's first Ready comes just
// after the load on mounting, so it asks again only if that failed.
function ServerCustomEmoji({ server, store }: { server: SavedServer; store: CustomEmojiStore }) {
  // Who is signed in, from the latest Ready, for their own role changes.
  const reader = useRef("");
  useEffect(() => {
    void store.load(server.id);
    return () => store.forget(server.id);
  }, [server.id, store]);
  useServerEvents(server.id, ({ payload }) => {
    switch (payload.case) {
      case "ready": {
        const reconnect = reader.current !== "";
        reader.current = payload.value.userId;
        if (reconnect || store.get(server.id).failed) void store.load(server.id);
        break;
      }
      case "customEmojiChanged":
        void store.load(server.id);
        break;
      case "memberRoleChanged":
        if (payload.value.userId === reader.current) void store.load(server.id);
        break;
    }
  });
  return null;
}

// A server's custom emoji: the list, by ID (`index`, null until it has
// loaded once) and whether it could not be loaded. The same object until
// it changes.
export function useCustomEmoji(serverId: string): CustomEmojiSet {
  const store = useContext(CustomEmojiContext);
  if (!store) throw new Error("Custom emoji need a CustomEmojiProvider above them");
  return useSyncExternalStore(store.subscribe, () => store.get(serverId));
}
