import { createContext, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import { clearFileCaches } from "../api/downloads";
import { rememberSavedServers, sweepDrafts } from "../api/drafts";
import type { ServerIdentity } from "../api/identity";
import { forgetServer, loadServers, moveToFront, type SavedServer } from "../api/servers";
import { keepSignIn } from "./keepSignIn";
import { refreshIdentity } from "./refreshIdentity";
import ServerListUnread from "./ServerListUnread";
import { serverList, type ServerListView } from "./serverList";

type ServersState = {
  servers: SavedServer[];
  // Keeps a new session and returns the server's local ID.
  signedIn: (origin: string, identity: ServerIdentity, token: string) => Promise<string>;
  // Asks a server for its name, icon and description, and keeps them.
  refreshIdentity: (server: SavedServer) => Promise<void>;
  // Puts a server first, the one the app opens on.
  switchTo: (id: string) => Promise<void>;
  forget: (id: string) => Promise<void>;
};

export const ServersContext = createContext<ServersState | null>(null);

// Holds the saved servers for the whole app, read from the keychain at
// launch. Nothing under it renders until that read has succeeded, so a
// route's guard never mistakes "not loaded yet" for "no such server", a
// link never lands on Welcome, and nothing can start a sign-in that would
// save over a list it hasn't seen. A read that fails is tried again each
// time the app becomes active, as when the device is unlocked after the
// app launched in the background.
export default function ServersProvider({ children }: { children: ReactNode }) {
  const [view, setView] = useState<ServerListView>({ state: "reading" });
  const [{ read, change }] = useState(() =>
    serverList(loadServers, (next) => {
      // The draft store (api/drafts) refuses a write for a server not
      // saved, so it is told the list as it changes: here, before the
      // render, so nothing under this provider can read or write a draft
      // while the store still knows of no server.
      if (next.state === "known") rememberSavedServers(next.servers.map((server) => server.id));
      setView(next);
    }),
  );

  useEffect(() => {
    read();
    const sub = AppState.addEventListener("change", (state) => state === "active" && read());
    return () => sub.remove();
  }, [read]);

  const signedIn = useCallback(
    (origin: string, identity: ServerIdentity, token: string) => keepSignIn(change, origin, identity, token),
    [change],
  );

  const refresh = useCallback((server: SavedServer) => refreshIdentity(change, server), [change]);

  const switchTo = useCallback(
    async (id: string) => {
      await change((list) => moveToFront(list, id));
    },
    [change],
  );

  // Forgetting a server is signing out of it, which also forgets every
  // picture and file the app has fetched (api/downloads).
  const forget = useCallback(
    async (id: string) => {
      await change((list) => forgetServer(list, id));
      await clearFileCaches();
    },
    [change],
  );

  const servers = view.state === "known" ? view.servers : null;

  // Once, as the list is first known, the draft store drops what has
  // expired and any forgotten server's folder. After the render, so the
  // first screen isn't waiting on the disk.
  const swept = useRef(false);
  useEffect(() => {
    if (!servers || swept.current) return;
    swept.current = true;
    sweepDrafts();
  }, [servers]);

  const state = useMemo(
    () => (servers ? { servers, signedIn, refreshIdentity: refresh, switchTo, forget } : null),
    [servers, signedIn, refresh, switchTo, forget],
  );

  if (view.state === "unread") return <ServerListUnread onRetry={read} />;
  if (!state) return null;
  return <ServersContext.Provider value={state}>{children}</ServersContext.Provider>;
}
