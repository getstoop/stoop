import { Code, ConnectError } from "@connectrpc/connect";
import { type ActivityCard, ActivityTab } from "@stoop/gen/stoop/chat/v1/activity_pb";
import type { ServerEvent } from "@stoop/gen/stoop/realtime/v1/realtime_pb";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  type ActivityFlags,
  type ActivityRead,
  loadActivityCards,
  loadReader,
  type Reader,
  readActivity,
} from "../api/activity";
import { markRead as markChannelRead, markThreadRead } from "../api/messages";
import { sessionToken } from "../api/servers";
import { useLoadOnReturn } from "../hooks/useLoadOnReturn";
import { dismissNotifications } from "../notifications/dismiss";
import { useServerEvents } from "../realtime/RealtimeProvider";
import type { SavedServer } from "../servers";
import {
  ACTIVITY_REFETCH_MS,
  activityBadge,
  activityReadFlags,
  type BadgeMark,
  type CardsRead,
  cardsAfterRead,
  refetchesActivity,
} from "./feed";

// One server's Activity: the open tab's cards from ListActivityCards
// (the other tab's as last loaded, shown while it loads again), and
// what both tabs' badges show (flags; feed.ts activityBadge). Nothing is
// merged here: loaded on mounting, on the socket's Ready
// (a reconnect, which coming back to the app brings; a few seconds
// without one load anyway) and on switching tabs, and loaded again a
// moment after any event that may have changed it (feed.ts
// refetchesActivity), the last load asked for winning. Reading through
// markRead takes the server's flags at once, loads the cards again,
// and takes the read's notifications out of the system's list
// (src/notifications/clear.ts). CredentialRevoked says the session has
// ended.

export type Feed =
  | { state: "loading" }
  | {
      state: "ready";
      token: string;
      reader: Reader;
      // Each tab's cards as last loaded; a tab not yet loaded has none.
      cards: Partial<Record<ActivityTab, ActivityCard[]>>;
      flags: ActivityFlags;
      // A tab whose first load failed, so it has no cards to show.
      failed?: ActivityTab;
    }
  // Only the server saying the session is over counts as signed out; it
  // stays so until this server's stack mounts again.
  | { state: "ended" }
  // Never loaded; a later load that fails keeps what was held.
  | { state: "failed" };

type Store = {
  feed: Feed;
  // The tab on screen, For you until another is picked.
  tab: ActivityTab;
  showTab: (tab: ActivityTab) => void;
  // Loads the open tab now; resolves once it has landed.
  refresh: () => Promise<void>;
  // Reads items, whole cards, or one tab's or section's. Throws when the
  // server refuses.
  markRead: (what: ActivityRead) => Promise<void>;
  // Moves a thread's read marker to its newest reply, which reads its
  // activity. Throws when the server refuses.
  readThread: (rootId: string) => Promise<void>;
  // Moves a conversation's read marker to its newest message, which reads
  // its activity, its threads' too, and its Messages count. Throws when
  // the server refuses.
  readConversation: (channelId: string) => Promise<void>;
};

const ActivityContext = createContext<Store | null>(null);

const unauthenticated = (err: unknown) => err instanceof ConnectError && err.code === Code.Unauthenticated;

export default function ActivityProvider({ server, children }: { server: SavedServer; children: ReactNode }) {
  const [feed, setFeed] = useState<Feed>({ state: "loading" });
  const feedRef = useRef(feed);
  feedRef.current = feed;
  const [tab, setTab] = useState(ActivityTab.FOR_YOU);
  const tabRef = useRef(tab);
  tabRef.current = tab;
  const reader = useRef<Reader | null>(null);
  // Counts loads started: one that lands after a later one started is
  // dropped, so a load from before a read never undoes it.
  const loads = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
      clearTimeout(timer.current);
    },
    [],
  );
  const set = useCallback((next: Feed | ((held: Feed) => Feed)) => {
    if (alive.current) setFeed(next);
  }, []);
  // The server said the session is over: nothing more to load.
  // Its notifications go too, however the end was learnt.
  const end = useCallback(() => {
    set({ state: "ended" });
    void dismissNotifications({ serverId: server.id, all: true });
  }, [set, server.id]);

  const token = useCallback(async () => {
    const held = feedRef.current;
    return held.state === "ready" ? held.token : await sessionToken(server.id).catch(() => null);
  }, [server.id]);

  const refresh = useCallback(async () => {
    clearTimeout(timer.current);
    const mine = ++loads.current;
    const open = tabRef.current;
    // A tab whose load failed shows the spinner again while this one runs.
    set((held) => (held.state === "ready" && held.failed !== undefined ? { ...held, failed: undefined } : held));
    const session = await sessionToken(server.id).catch(() => null);
    if (!session) {
      end();
      return;
    }
    try {
      const [{ cards, flags }, me] = await Promise.all([
        loadActivityCards(server.origin, session, open),
        reader.current ?? loadReader(server.origin, session),
      ]);
      reader.current = me;
      if (mine !== loads.current) return;
      set((held) =>
        held.state === "ended"
          ? held
          : {
              state: "ready",
              token: session,
              reader: me,
              cards: { ...(held.state === "ready" ? held.cards : {}), [open]: cards },
              flags,
            },
      );
    } catch (err) {
      if (unauthenticated(err)) end();
      else if (mine === loads.current) {
        set((held) =>
          held.state === "ended"
            ? held
            : held.state === "ready"
              ? held.cards[open]
                ? held
                : { ...held, failed: open }
              : { state: "failed" },
        );
      }
    }
  }, [server, set, end]);

  // A load once the events asking for one have paused.
  const refetch = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void refresh(), ACTIVITY_REFETCH_MS);
  }, [refresh]);

  const showTab = useCallback(
    (next: ActivityTab) => {
      if (next === tabRef.current) return;
      tabRef.current = next;
      setTab(next);
      void refresh();
    },
    [refresh],
  );

  // A read the server took, on the cards held (feed.ts cardsAfterRead)
  // with its flags when it says them, then the load that puts them
  // right; one started before the read is dropped.
  const stamp = useCallback(
    (read: CardsRead, flags?: ActivityFlags) => {
      set((held) => {
        if (held.state !== "ready") return held;
        const cards: Partial<Record<ActivityTab, ActivityCard[]>> = {};
        for (const [tab, list] of Object.entries(held.cards)) {
          if (list) cards[Number(tab) as ActivityTab] = cardsAfterRead(list, Number(tab) as ActivityTab, read);
        }
        return { ...held, cards, flags: flags ?? held.flags };
      });
      void refresh();
    },
    [set, refresh],
  );

  const markRead = useCallback(
    async (what: ActivityRead) => {
      const session = await token();
      if (!session) throw new Error("Signed out.");
      try {
        const flags = await readActivity(server.origin, session, what);
        stamp(what, flags);
        // What was read no longer waits in the system's list: a whole
        // card's notifications go by the items held on it (a card holds
        // at most five; the rest go when their place is read).
        const held = feedRef.current;
        const itemIds =
          "ids" in what
            ? what.ids
            : "cardKeys" in what && held.state === "ready"
              ? Object.values(held.cards)
                  .flat()
                  .filter((card) => card && what.cardKeys.includes(card.key))
                  .flatMap((card) => card?.items.map((item) => item.id) ?? [])
              : null;
        void dismissNotifications({
          serverId: server.id,
          ...(itemIds ? { itemIds } : "tab" in what ? { activityTab: what.tab, section: what.section } : { itemIds: [] }),
        });
      } catch (err) {
        if (unauthenticated(err)) end();
        throw err;
      }
    },
    [server.origin, server.id, token, stamp, end],
  );

  const readThread = useCallback(
    async (rootId: string) => {
      const session = await token();
      if (!session) throw new Error("Signed out.");
      try {
        await markThreadRead(server.origin, session, rootId);
      } catch (err) {
        if (unauthenticated(err)) end();
        throw err;
      }
      // The marker read the thread's items; the flags come with the load.
      stamp({ threadRootId: rootId });
      // Its notifications go now, ahead of the ThreadRead event.
      void dismissNotifications({ serverId: server.id, threadRootId: rootId });
    },
    [server.origin, server.id, token, stamp, end],
  );

  const readConversation = useCallback(
    async (channelId: string) => {
      const session = await token();
      if (!session) throw new Error("Signed out.");
      try {
        await markChannelRead(server.origin, session, channelId, "");
      } catch (err) {
        if (unauthenticated(err)) end();
        throw err;
      }
      stamp({ channelId });
      // The marker read the conversation's thread items too.
      void dismissNotifications({ serverId: server.id, conversationId: channelId });
    },
    [server.origin, server.id, token, stamp, end],
  );

  // Loaded on mounting and on coming back from the background, unless
  // the socket's Ready loads it first.
  const readyCame = useLoadOnReturn(refresh);

  useServerEvents(server.id, (event: ServerEvent) => {
    switch (event.payload.case) {
      case "credentialRevoked":
        end();
        return;
      case "ready":
        readyCame();
        void refresh();
        return;
    }
    // A read elsewhere says what the badges show now; the cards follow
    // with the refetch.
    const flags = activityReadFlags(event);
    if (flags) set((held) => (held.state === "ready" ? { ...held, flags } : held));
    if (refetchesActivity(event, reader.current?.id)) refetch();
  });

  const store = useMemo(
    () => ({ feed, tab, showTab, refresh, markRead, readThread, readConversation }),
    [feed, tab, showTab, refresh, markRead, readThread, readConversation],
  );
  return <ActivityContext.Provider value={store}>{children}</ActivityContext.Provider>;
}

// The current server's Activity and what reads it.
export function useActivity(): Store {
  const store = useContext(ActivityContext);
  if (!store) throw new Error("useActivity needs an ActivityProvider above it");
  return store;
}

// The Activity tab's badge (feed.ts activityBadge), none until loaded.
export function useActivityBadge(): BadgeMark {
  const { feed } = useActivity();
  return feed.state === "ready" ? activityBadge(feed.flags) : null;
}
