import { create } from "zustand";
import type { UserPresence } from "../gen/stoop/realtime/v1/realtime_pb";

// Ephemeral connection/UI state lives in zustand; server data lives in
// TanStack Query caches.

export type ConnectionStatus =
  | "disconnected"
  | "connecting"
  | "connected"
  | "reconnecting";

// How long a typing hint stays visible without a refresh.
export const TYPING_TTL_MS = 5000;

// Where typing hints are kept: a channel's own composer, or one thread's.
export function typingKey(channelId: string, threadRootId = ""): string {
  return threadRootId ? `${channelId}/${threadRootId}` : channelId;
}

interface ConnectionState {
  status: ConnectionStatus;
  userId: string | null;
  // The channel currently on screen, so realtime handlers can tell "new
  // message in the channel I'm reading" from "new message elsewhere"; null
  // while it is not being read (routes/Channel/beingRead.ts).
  activeChannelId: string | null;
  // Whether that channel's list is at the bottom of what it holds, as its
  // pill has it (routes/Channel/MessageList); true with no list drawn.
  atBottom: boolean;
  // The same of the thread open in the side panel, whose list sits beside
  // the channel's.
  threadAtBottom: boolean;
  // Users with a live connection who share a space with us (from Ready,
  // kept current by PresenceChanged).
  online: Set<string>;
  // userId → on do not disturb, for everyone online (from Ready.presences,
  // kept current by PresenceChanged). Our own is the signed-in user's
  // (api/presence.ts).
  dnd: Record<string, boolean>;
  // userId → every connection they hold is a mobile app's, for everyone
  // online (the same sources as dnd).
  mobile: Record<string, boolean>;
  // typingKey → userId → expiry (ms since epoch) for "is typing…" hints.
  typing: Record<string, Record<string, number>>;
  // The server has a newer web build than this page (api/webBuild.ts):
  // set by Ready, and only a refresh clears it.
  pageOutdated: boolean;
  setStatus: (status: ConnectionStatus) => void;
  setUserId: (userId: string) => void;
  setActiveChannel: (channelId: string | null) => void;
  setAtBottom: (atBottom: boolean) => void;
  setThreadAtBottom: (threadAtBottom: boolean) => void;
  setOnline: (ids: string[]) => void;
  setPresences: (list: UserPresence[]) => void;
  setPresence: (
    userId: string,
    online: boolean,
    dnd: boolean,
    mobile: boolean,
  ) => void;
  setTyping: (key: string, userId: string) => void;
  setPageOutdated: () => void;
  expireTyping: () => void;
}

export const useConnectionStore = create<ConnectionState>((set) => ({
  status: "disconnected",
  userId: null,
  activeChannelId: null,
  atBottom: true,
  threadAtBottom: true,
  online: new Set(),
  dnd: {},
  mobile: {},
  typing: {},
  pageOutdated: false,
  setStatus: (status) => set({ status }),
  setPageOutdated: () => set({ pageOutdated: true }),
  setUserId: (userId) => set({ userId }),
  setActiveChannel: (activeChannelId) => set({ activeChannelId }),
  // Told on every scroll: the same answer changes nothing.
  setAtBottom: (atBottom) =>
    set((s) => (s.atBottom === atBottom ? s : { atBottom })),
  setThreadAtBottom: (threadAtBottom) =>
    set((s) => (s.threadAtBottom === threadAtBottom ? s : { threadAtBottom })),
  setOnline: (ids) => set({ online: new Set(ids) }),
  setPresences: (list) =>
    set({
      dnd: Object.fromEntries(list.map((p) => [p.userId, p.dnd])),
      mobile: Object.fromEntries(list.map((p) => [p.userId, p.mobile])),
    }),
  setPresence: (userId, online, isDnd, isMobile) =>
    set((s) => {
      const next = new Set(s.online);
      const dnd = { ...s.dnd };
      const mobile = { ...s.mobile };
      if (online) {
        next.add(userId);
        dnd[userId] = isDnd;
        mobile[userId] = isMobile;
      } else {
        next.delete(userId);
        delete dnd[userId];
        delete mobile[userId];
      }
      return { online: next, dnd, mobile };
    }),
  setTyping: (key, userId) =>
    set((s) => ({
      typing: {
        ...s.typing,
        [key]: {
          ...(s.typing[key] ?? {}),
          [userId]: Date.now() + TYPING_TTL_MS,
        },
      },
    })),
  expireTyping: () =>
    set((s) => {
      const now = Date.now();
      const typing: Record<string, Record<string, number>> = {};
      let changed = false;
      for (const [ch, users] of Object.entries(s.typing)) {
        const live = Object.fromEntries(
          Object.entries(users).filter(([, until]) => until > now),
        );
        if (Object.keys(live).length !== Object.keys(users).length)
          changed = true;
        if (Object.keys(live).length > 0) typing[ch] = live;
      }
      return changed ? { typing } : {};
    }),
}));
