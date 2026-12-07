import type { MessageAuthor } from "@stoop/gen/stoop/chat/v1/message_pb";
import { createContext, type ReactNode, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { loadBlockedPeople } from "../api/blocks";
import { sessionToken } from "../api/servers";
import { useServerEvents } from "../realtime/RealtimeProvider";
import { type SavedServer, useServers } from "../servers";
import { sessionKey } from "../servers/sessionKey";
import { type BlocksStore, blocksStore } from "./store";

// Who this account has blocked on each saved server, at the root of the
// app inside the realtime provider (store.ts for the rules). A screen
// reads a server's list with the hooks below and tells it of a block or
// an unblock it made with useBlocks.

const BlocksContext = createContext<BlocksStore | null>(null);

export default function BlocksProvider({ children }: { children: ReactNode }) {
  const { servers } = useServers();
  // The servers saved now, for a load to find its server's address.
  const savedNow = useRef(servers);
  savedNow.current = servers;
  const [store] = useState(() =>
    blocksStore({
      list: async (serverId) => {
        const server = savedNow.current.find((saved) => saved.id === serverId);
        const token = server && (await sessionToken(serverId));
        if (!server || !token) throw new Error("Signed out.");
        return loadBlockedPeople(server.origin, token);
      },
    }),
  );

  return (
    <BlocksContext.Provider value={store}>
      {servers.map((server) => (
        <ServerBlocks key={sessionKey(server)} server={server} store={store} />
      ))}
      {children}
    </BlocksContext.Provider>
  );
}

// One session's list: asked for as it mounts and on every Ready. It
// unmounts when the server is forgotten or signed in to again, perhaps
// as someone else, and what was held goes with it.
function ServerBlocks({ server, store }: { server: SavedServer; store: BlocksStore }) {
  useEffect(() => {
    void store.load(server.id);
    return () => store.forget(server.id);
  }, [server.id, store]);
  useServerEvents(server.id, ({ payload }) => {
    if (payload.case === "ready") void store.load(server.id);
  });
  return null;
}

function useBlocksStore(): BlocksStore {
  const store = useContext(BlocksContext);
  if (!store) throw new Error("The block list needs a BlocksProvider above it");
  return store;
}

// What a screen does to the list: `load` asks a server for it again
// (settling once the answer is in, never rejecting), and the two notes
// say the server has just taken a block or an unblock made here, a
// block with the person's row (blockedRow makes one of a profile). The
// same object for the app's life.
export function useBlocks(): Pick<BlocksStore, "load" | "noteBlocked" | "noteUnblocked"> {
  return useBlocksStore();
}

// The people blocked on a server, newest block first, or undefined
// until its list has loaded once.
export function useBlockedPeople(serverId: string): readonly MessageAuthor[] | undefined {
  const store = useBlocksStore();
  return useSyncExternalStore(store.subscribe, () => store.get(serverId).people);
}

// Everyone blocked on a server, by ID: empty until known. The same set
// until who is in it changes.
export function useBlockedIds(serverId: string): ReadonlySet<string> {
  const store = useBlocksStore();
  return useSyncExternalStore(store.subscribe, () => store.get(serverId).ids);
}

// What the latest load of a server's list failed with, or undefined
// when it did not fail: for a screen to say the server is out of reach
// or the sign-in has ended.
export function useBlockedLoadFailure(serverId: string): unknown {
  const store = useBlocksStore();
  return useSyncExternalStore(store.subscribe, () => store.get(serverId).failure);
}
