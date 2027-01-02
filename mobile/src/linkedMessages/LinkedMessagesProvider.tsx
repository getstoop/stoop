import type { LinkedMessage } from "@stoop/core/shareLinks";
import type { Channel } from "@stoop/gen/stoop/chat/v1/channel_pb";
import type { Message } from "@stoop/gen/stoop/chat/v1/message_pb";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { loadLinkedChannels, loadLinkedMessage } from "../api/linkedMessages";
import { sessionToken } from "../api/servers";
import { useServerEvents } from "../realtime/RealtimeProvider";
import { type SavedServer, useServers } from "../servers";
import { sessionKey } from "../servers/sessionKey";
import { type Copies, copies } from "./copies";
import { channelsGone, channelsStale, messageGone, messageStale } from "./stale";

// What links to messages and the cards under them show, at the root of
// the app inside the realtime provider: each message linked and the
// channels of its space, held per server (copies.ts) and asked for again
// when an event makes them stale (stale.ts), as web keeps its copies.

type Store = {
  messages: Copies<LinkedMessage, Message | null>;
  // By space ID.
  channels: Copies<string, Channel[]>;
};

const LinkedMessagesContext = createContext<Store | null>(null);

export default function LinkedMessagesProvider({ children }: { children: ReactNode }) {
  const { servers } = useServers();
  // The servers saved now, for a request to find its server's address.
  const savedNow = useRef(servers);
  savedNow.current = servers;
  const [store] = useState<Store>(() => {
    const session = async (serverId: string) => {
      const server = savedNow.current.find((saved) => saved.id === serverId);
      const token = server && (await sessionToken(serverId));
      if (!server || !token) throw new Error("Signed out.");
      return { origin: server.origin, token };
    };
    return {
      messages: copies(
        async (serverId, target) => {
          const { origin, token } = await session(serverId);
          return loadLinkedMessage(origin, token, target);
        },
        ({ channelId, threadRootId, messageId }) => `${channelId}/${threadRootId}/${messageId}`,
      ),
      channels: copies(
        async (serverId, spaceId) => {
          const { origin, token } = await session(serverId);
          return loadLinkedChannels(origin, token, spaceId);
        },
        (spaceId) => spaceId,
      ),
    };
  });

  return (
    <LinkedMessagesContext.Provider value={store}>
      {servers.map((server) => (
        <ServerLinkedMessages key={sessionKey(server)} server={server} store={store} />
      ))}
      {children}
    </LinkedMessagesContext.Provider>
  );
}

// One session's copies, kept fresh by its socket. It unmounts when the
// server is forgotten or signed in to again, perhaps as someone else,
// and what was held goes with it.
function ServerLinkedMessages({ server, store }: { server: SavedServer; store: Store }) {
  useEffect(
    () => () => {
      store.messages.forget(server.id);
      store.channels.forget(server.id);
    },
    [server.id, store],
  );
  // Who the session is, as its socket's Ready says.
  const myUserId = useRef<string | undefined>(undefined);
  useServerEvents(server.id, ({ payload }) => {
    if (payload.case === "ready") myUserId.current = payload.value.userId;
    store.messages.drop(server.id, (target, held) => messageGone(payload, target, held));
    store.messages.refresh(server.id, (target, held) => messageStale(payload, target, held));
    store.channels.drop(server.id, (spaceId) => channelsGone(payload, spaceId, myUserId.current));
    store.channels.refresh(server.id, (spaceId) => channelsStale(payload, spaceId));
  });
  return null;
}

export type Linked = { channel: Channel; message: Message };

// The message a link names and its channel, for the link's card, or
// undefined until both are in, and for a message that gets no card: one
// that is gone, or in a space or a channel the reader isn't in, or in a
// private channel. Only a message that may get one is asked for.
export function useLinkedMessage(serverId: string, target: LinkedMessage): Linked | undefined {
  return useLinkedMessages(
    serverId,
    useMemo(() => [target], [target]),
  )[0];
}

// The same for each of several links, in their order. The targets are the
// same array from one render to the next, and so is the answer until
// something in it changes.
export function useLinkedMessages(serverId: string, targets: LinkedMessage[]): (Linked | undefined)[] {
  const store = useContext(LinkedMessagesContext);
  if (!store) throw new Error("A linked message needs a LinkedMessagesProvider above it");
  const spaceIds = useMemo(() => targets.map((target) => target.spaceId), [targets]);
  const lists = useCopies(store.channels, serverId, spaceIds);
  const channels = useMemo(
    () =>
      targets.map((target, index) =>
        lists[index]?.find((channel) => channel.id === target.channelId && !channel.private),
      ),
    [targets, lists],
  );
  const asks = useMemo(() => targets.map((target, index) => (channels[index] ? target : null)), [targets, channels]);
  const messages = useCopies(store.messages, serverId, asks);
  return useMemo(
    () =>
      channels.map((channel, index) => {
        const message = messages[index];
        return channel && message && !message.deleted ? { channel, message } : undefined;
      }),
    [channels, messages],
  );
}

// Copies watched while the caller is mounted; none for a null ask.
function useCopies<Ask, Value>(
  store: Copies<Ask, Value>,
  serverId: string,
  asks: (Ask | null)[],
): (Value | undefined)[] {
  const watch = useCallback(
    (listener: () => void) => {
      const stops = asks.map((ask) => ask !== null && store.watch(serverId, ask, listener));
      return () => {
        for (const stop of stops) if (stop) stop();
      };
    },
    [store, serverId, asks],
  );
  // The array last returned, kept while what it holds is the same, as
  // useSyncExternalStore asks.
  const last = useRef<(Value | undefined)[]>([]);
  return useSyncExternalStore(watch, () => {
    const now = asks.map((ask) => (ask === null ? undefined : store.get(serverId, ask)));
    const same = now.length === last.current.length && now.every((value, index) => value === last.current[index]);
    if (!same) last.current = now;
    return last.current;
  });
}
