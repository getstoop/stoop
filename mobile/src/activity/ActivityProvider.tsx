import { timestampNow } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError } from "@connectrpc/connect";
import {
  type ActivityData,
  needsOlderPageForNew,
  type ReadPlace,
  readMayClearActivity,
  withActivityItem,
  withActivityRead,
  withOlderPages,
} from "@stoop/core/activity";
import type { ActivityItem } from "@stoop/gen/stoop/chat/v1/activity_pb";
import type { ServerEvent } from "@stoop/gen/stoop/realtime/v1/realtime_pb";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { loadActivity, loadOlderActivity, loadReader, type Reader, readActivity } from "../api/activity";
import { sessionToken } from "../api/servers";
import { useLoadOnReturn } from "../hooks/useLoadOnReturn";
import { dismissNotifications } from "../notifications/dismiss";
import { useServerEvents } from "../realtime/RealtimeProvider";
import type { SavedServer } from "../servers";
import {
  deletionMayClearActivity,
  goneChannelDropsOlder,
  olderAfterDelete,
  olderAfterLoad,
  olderAfterRead,
  ownPostRead,
} from "./feed";

// One server's activity feed, as web keeps it in its query cache
// (web/src/api/activity.ts): the first page of ListActivity and the
// server's unread count, held for the Activity tab, with the older pages
// the tab has scrolled to beside it, so a read stamps them too; while
// the server counts more unread than those pages show, the next older
// page is loaded without a scroll, up to a bound (core
// needsOlderPageForNew), so New holds everything counted. The
// tab's badge is not counted from it (src/alerts). Loaded on mounting
// and on the socket's Ready (a reconnect, which coming back to the app
// brings; a few seconds without one load anyway); kept current by
// ActivityItemCreated; loaded again when a read marker moved where it
// could have read something held (core readMayClearActivity), a message
// that may have an item was deleted (the server deletes its items and
// says nothing of them; a thread's root takes its replies' items too), or a mute or a deleted channel made what is
// held stale, or the space's reports changed (ReportsChanged: a report's
// item is refreshed and deleted with no event of its own) or the
// reader's role in a space, or their membership, did. CredentialRevoked says the session has ended. Reading
// through markRead stamps the items here as the server answers, since
// MarkActivityRead sends no event, and takes their notifications out of
// the system's list (src/notifications/clear.ts).

export type Feed =
  | { state: "loading" }
  | {
      state: "ready";
      token: string;
      data: ActivityData;
      reader: Reader;
      // The pages past the first the tab has loaded, oldest last, and
      // whether the last of them came back empty.
      older: ActivityItem[];
      exhausted: boolean;
    }
  // Only the server saying the session is over counts as signed out; it
  // stays so until this server's stack mounts again.
  | { state: "ended" }
  // Never loaded; a later load that fails keeps what was held.
  | { state: "failed" };

type Store = {
  feed: Feed;
  // Loads the first page again; resolves once it has landed.
  refresh: () => Promise<void>;
  // A pull: the first page again, with the older pages dropped.
  reload: () => Promise<void>;
  // The page older than everything held; nothing past the oldest.
  loadMore: () => Promise<void>;
  // Reads items, or everything. Throws when the server refuses.
  markRead: (ids: string[] | "all") => Promise<void>;
};

const ActivityContext = createContext<Store | null>(null);

const unauthenticated = (err: unknown) => err instanceof ConnectError && err.code === Code.Unauthenticated;

export default function ActivityProvider({ server, children }: { server: SavedServer; children: ReactNode }) {
  const [feed, setFeed] = useState<Feed>({ state: "loading" });
  const feedRef = useRef(feed);
  feedRef.current = feed;
  const reader = useRef<Reader | null>(null);
  // The load in flight, whether another was asked for while it ran, and
  // the items delivered meanwhile, laid over what it brings back so an
  // item created after the server answered isn't lost.
  const loading = useRef<Promise<void> | null>(null);
  // The same, as state, for the fill below: it must run once more after
  // the load lands, whatever order React renders the landing in.
  const [loadingFirst, setLoadingFirst] = useState(false);
  const again = useRef(false);
  const arrived = useRef<ActivityItem[] | null>(null);
  // Counts reads stamped: a load answered from before one is dropped (and
  // goes again) rather than undoing it.
  const reads = useRef(0);
  // Counts pulls: an older page asked for before one lands nowhere.
  const pulls = useRef(0);
  const paging = useRef(false);
  // Pages loaded for New's sake since the last pull, against the bound.
  const autoPages = useRef(0);
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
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

  const loadOnce = useCallback(async () => {
    arrived.current = [];
    const readsBefore = reads.current;
    const session = await sessionToken(server.id).catch(() => null);
    if (!session) {
      end();
      return;
    }
    try {
      const [first, me] = await Promise.all([
        loadActivity(server.origin, session),
        reader.current ?? loadReader(server.origin, session),
      ]);
      reader.current = me;
      if (reads.current !== readsBefore) {
        again.current = true;
        return;
      }
      let data = first;
      for (const item of arrived.current ?? []) data = withActivityItem(data, item);
      const readAt = timestampNow();
      set((held) =>
        held.state === "ended"
          ? held
          : held.state === "ready"
            ? { ...held, token: session, data, reader: me, older: olderAfterLoad(held.older, data, readAt) }
            : { state: "ready", token: session, data, reader: me, older: [], exhausted: false },
      );
    } catch (err) {
      if (unauthenticated(err)) end();
      else set((held) => (held.state === "ready" || held.state === "ended" ? held : { state: "failed" }));
    } finally {
      arrived.current = null;
    }
  }, [server, set, end]);

  // One load at a time: asked again while one runs, it goes once more
  // when that lands, and both callers wait for the last.
  const refresh = useCallback(() => {
    if (loading.current) {
      again.current = true;
      return loading.current;
    }
    const run = async () => {
      do {
        again.current = false;
        await loadOnce();
      } while (again.current && alive.current);
      loading.current = null;
      if (alive.current) setLoadingFirst(false);
    };
    setLoadingFirst(true);
    loading.current = run();
    return loading.current;
  }, [loadOnce]);

  const reload = useCallback(() => {
    pulls.current++;
    paging.current = false;
    autoPages.current = 0;
    set((held) => (held.state === "ready" ? { ...held, older: [], exhausted: false } : held));
    return refresh();
  }, [refresh, set]);

  // The page older than everything held, asked for by the list's end or,
  // forNew, by the rule below.
  const loadOlder = useCallback(
    async (forNew: boolean) => {
      const held = feedRef.current;
      if (held.state !== "ready" || held.exhausted || paging.current) return;
      const last = held.older.at(-1) ?? held.data.items.at(-1);
      if (!last) return;
      const pull = pulls.current;
      paging.current = true;
      if (forNew) autoPages.current++;
      try {
        const page = await loadOlderActivity(server.origin, held.token, last.id);
        if (pull !== pulls.current) return;
        set((now) =>
          now.state === "ready"
            ? { ...now, older: [...now.older, ...page], exhausted: now.exhausted || page.length === 0 }
            : now,
        );
      } catch (err) {
        // Otherwise reaching the end again asks again.
        if (unauthenticated(err)) end();
      } finally {
        if (pull === pulls.current) paging.current = false;
      }
    },
    [server.origin, set, end],
  );
  const loadMore = useCallback(() => loadOlder(false), [loadOlder]);

  // New holds everything the server counts: after a load lands (the
  // first page, or an older one) the next older page is asked for while
  // the rule says so. Not while the first page is being loaded again,
  // which could replace what the page would be asked before; that gate
  // is state, so its lifting runs this once more over what landed.
  useEffect(() => {
    if (feed.state !== "ready" || loadingFirst) return;
    const held = withOlderPages(feed.data.items, feed.older);
    if (needsOlderPageForNew(feed.data.unreadCount, held, feed.exhausted, autoPages.current)) loadOlder(true);
  }, [feed, loadingFirst, loadOlder]);

  // What the server answered for a read, stamped on the items held, the
  // older pages too.
  const stampRead = useCallback(
    (ids: string[] | "all", unreadCount: number) => {
      reads.current++;
      const readAt = timestampNow();
      set((held) =>
        held.state === "ready"
          ? {
              ...held,
              data: withActivityRead(held.data, ids, unreadCount, readAt),
              older: olderAfterRead(held.older, held.data, ids, readAt),
            }
          : held,
      );
    },
    [set],
  );

  const markRead = useCallback(
    async (ids: string[] | "all") => {
      const session = await token();
      if (!session) throw new Error("Signed out.");
      try {
        stampRead(ids, await readActivity(server.origin, session, ids));
        // What was read no longer waits in the system's list.
        void dismissNotifications({ serverId: server.id, ...(ids === "all" ? { all: true } : { itemIds: ids }) });
      } catch (err) {
        if (unauthenticated(err)) end();
        throw err;
      }
    },
    [server.origin, token, stampRead, end],
  );

  // Loaded on mounting and on coming back from the background, unless
  // the socket's Ready loads it first.
  const readyCame = useLoadOnReturn(refresh);

  // A read marker that moved, on this phone or another device, read the
  // activity it passed on the server; fetched again when that could be
  // something held.
  const afterRead = useCallback(
    (place: ReadPlace) => {
      const held = feedRef.current;
      if (held.state === "ready" && readMayClearActivity(held.data, place)) refresh();
    },
    [refresh],
  );

  useServerEvents(server.id, (event: ServerEvent) => {
    const payload = event.payload;
    switch (payload.case) {
      case "credentialRevoked":
        end();
        break;
      case "ready":
        readyCame();
        refresh();
        break;
      case "activityItemCreated": {
        const item = payload.value.item;
        if (!item) break;
        arrived.current?.push(item);
        set((held) => (held.state === "ready" ? { ...held, data: withActivityItem(held.data, item) } : held));
        break;
      }
      case "channelRead":
        afterRead({ channelId: payload.value.channelId });
        break;
      case "threadRead":
        afterRead({ threadRootId: payload.value.rootMessageId });
        break;
      case "messageCreated": {
        // The reader's own post moved their marker (feed ownPostRead).
        const channelId = ownPostRead(payload.value, reader.current?.id);
        if (channelId) afterRead({ channelId });
        break;
      }
      case "messageDeleted": {
        const { messageId } = payload.value;
        const held = feedRef.current;
        if (held.state !== "ready" || !deletionMayClearActivity(held.data, held.older, messageId)) break;
        set((now) => (now.state === "ready" ? { ...now, older: olderAfterDelete(now.older, messageId) } : now));
        refresh();
        break;
      }
      // The channel's items went with it (deleted, or left by the
      // reader): the first page again keeps the older pages, so where
      // they hold any, or may be about to, the feed is loaded afresh.
      case "channelDeleted": {
        const held = feedRef.current;
        const older = held.state === "ready" ? held.older : [];
        if (goneChannelDropsOlder(older, payload.value.channelId, paging.current)) reload();
        else refresh();
        break;
      }
      // A report's item is refreshed by a later report and deleted as
      // its case closes, neither with an event of its own; and losing
      // the moderator's role, or the space, takes its report items with
      // it (the server hides them; the feed is only asked again). A
      // report about a person, to a server admin, is the same.
      case "reportsChanged":
      case "userReportsChanged":
        refresh();
        break;
      case "memberRoleChanged":
      case "memberRemoved":
        if (payload.value.userId === reader.current?.id) refresh();
        break;
      // The mute stamps on the items held are stale, or a space's
      // items went with it.
      case "channelMuted":
      case "spaceMuted":
      case "spaceDeleted":
        refresh();
        break;
    }
  });

  const store = useMemo(
    () => ({ feed, refresh, reload, loadMore, markRead }),
    [feed, refresh, reload, loadMore, markRead],
  );
  return <ActivityContext.Provider value={store}>{children}</ActivityContext.Provider>;
}

// The current server's activity feed and what reads it.
export function useActivity(): Store {
  const store = useContext(ActivityContext);
  if (!store) throw new Error("useActivity needs an ActivityProvider above it");
  return store;
}
