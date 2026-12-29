import { retryIcons } from "../api/iconRetries";
import { useServerEvents } from "../realtime/RealtimeProvider";
import { type SavedServer, useServers } from "./index";
import { sessionKey } from "./sessionKey";

// Keeps every saved server's name, icon and description current
// (refreshIdentity.ts), asking each as its socket says Ready: when the
// app first connects to it, after every reconnect, and each time the app
// comes back to the foreground, the sockets having closed in the
// background (RealtimeProvider; a call's server keeps its own, and waits
// for its next Ready). So there is no timer of its own, and a
// server the app can't reach isn't asked. Draws nothing.
export default function RefreshIdentities() {
  const { servers, refreshIdentity } = useServers();
  return servers.map((server) => <OnReady key={sessionKey(server)} server={server} refresh={refreshIdentity} />);
}

function OnReady({ server, refresh }: { server: SavedServer; refresh: (server: SavedServer) => Promise<void> }) {
  useServerEvents(server.id, (event) => {
    if (event.payload.case !== "ready") return;
    void refresh(server);
    // In reach again: an icon that wouldn't load gets another try.
    retryIcons(server.origin);
  });
  return null;
}
