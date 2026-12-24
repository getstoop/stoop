import { useEffect, useSyncExternalStore } from "react";
import { sendClientEvent } from "../api/ws";
import { useConnectionStore } from "../stores/connection";

const fallback = new Map<string, boolean>();
function subscribe(fn: () => void) {
  window.addEventListener("storage", fn);
  window.addEventListener("sharing-change", fn);
  return () => {
    window.removeEventListener("storage", fn);
    window.removeEventListener("sharing-change", fn);
  };
}

export function useSharing(spaceId: string) {
  const user = useConnectionStore((s) => s.userId);
  const key = `stoop.share-view.${user}.${spaceId}`;
  const sharing = useSyncExternalStore(subscribe, () => {
    if (!user || !spaceId) return false;
    if (fallback.has(key)) return !!fallback.get(key);
    try {
      return localStorage.getItem(key) !== "off";
    } catch {
      return true;
    }
  });
  function toggle() {
    try {
      localStorage.setItem(key, sharing ? "off" : "on");
      fallback.delete(key);
    } catch {
      fallback.set(key, !sharing);
    }
    window.dispatchEvent(new Event("sharing-change"));
  }
  return { sharing, toggle };
}

export function useSharedChannel(spaceId: string, channelId?: string) {
  const connected = useConnectionStore((s) => s.status === "connected");
  const { sharing } = useSharing(spaceId);
  const active = sharing && connected && !!channelId;
  useEffect(() => {
    if (!active) return;
    const send = (id: string) =>
      sendClientEvent({
        payload: { case: "viewing", value: { spaceId, channelId: id } },
      });
    const leave = () => send("");
    const sync = () => send(document.hidden ? "" : channelId);
    sync();
    window.addEventListener("focus", sync);
    window.addEventListener("pageshow", sync);
    window.addEventListener("pagehide", leave);
    document.addEventListener("visibilitychange", sync);
    return () => {
      window.removeEventListener("focus", sync);
      window.removeEventListener("pageshow", sync);
      window.removeEventListener("pagehide", leave);
      document.removeEventListener("visibilitychange", sync);
      leave();
    };
  }, [active, spaceId, channelId]);
  return active;
}
