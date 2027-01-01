import { type TypingHints, typingKey } from "@stoop/core/typing";
import type { ServerEvent } from "@stoop/gen/stoop/realtime/v1/realtime_pb";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { sessionToken } from "../api/servers";
import { sendTimeZone } from "../api/timeZone";
import { isInFront, onInFront } from "../inFront";
import { type SavedServer, useServers } from "../servers";
import { sessionKey, sessionLives } from "../servers/sessionKey";
import { reportActive } from "./activeReport";
import { applyPresenceEvent, type Presence, presenceOf, type PresenceRoster } from "./presence";
import { type RosterStore, rosterStore } from "./rosterStore";
import { type ClientEventInit, openRealtime, type Realtime } from "./socket";
import { reportTimeZone } from "./timeZoneReport";
import { typingHints } from "./typingHints";
import { applyVoiceEvent, type VoiceRoster } from "./voice";

// Who is in voice on each server.
const VoiceContext = createContext<RosterStore<VoiceRoster>>(rosterStore());
// Who is online on each server.
const PresenceContext = createContext<RosterStore<PresenceRoster>>(rosterStore());
// Who is typing on each server.
const TypingContext = createContext<RosterStore<TypingHints>>(rosterStore());

type Listener = (event: ServerEvent) => void;
export type Subscribe = (serverId: string, listener: Listener) => () => void;
// By server ID: what each screen listening there is handed, every event.
type Listeners = Map<string, Set<Listener>>;
const ListenersContext = createContext<Listeners>(new Map());
// By server ID: the socket open to it, for what the app tells the server.
type Sockets = Map<string, Realtime>;
const SocketsContext = createContext<Sockets>(new Map());
// The servers saved now, for what asks outside a render whether a
// session is still its server's (useLocalEvent).
const SavedNowContext = createContext<{ current: SavedServer[] }>({ current: [] });
// Says which server this account is in a voice call on, or none
// (useInCallOn).
const InCallContext = createContext<(serverId: string | undefined) => void>(() => {});

// Holds a realtime socket to every server on the phone while the app is
// in the foreground, so the person shows online, on mobile, everywhere
// they are signed in, not only on the server on screen. Going to the
// background closes them all at once, but for the server a voice call is
// on: it forgets where a call is with the socket, so that one stays open
// until the call ends. A server whose socket closed keeps the person
// online for its grace period, so a quick trip to another app doesn't
// flicker. Who is in each voice room, who is online and who is typing
// are kept here; a screen that needs other events listens for them with
// useServerEvents.
// Each socket also tells its server whether the person is here
// (activeReport.ts), which only quiets their pushes elsewhere, and which
// time zone the phone is in (timeZoneReport.ts), over an RPC of its own.
export default function RealtimeProvider({ children }: { children: ReactNode }) {
  const { servers } = useServers();
  const [active, setActive] = useState(isInFront);
  const [voice] = useState(() => rosterStore<VoiceRoster>());
  const [presence] = useState(() => rosterStore<PresenceRoster>());
  const [typing] = useState(() => rosterStore<TypingHints>());
  // Each session's voice roster as it last was, which outlives its
  // socket: the next Ready is put in its order (applyVoiceEvent), so
  // nobody in a room changes place over a reconnect.
  const voiceBefore = useRef(new Map<string, VoiceRoster>()).current;
  // A session that is over (signed out, signed in again) is forgotten.
  useEffect(() => {
    const current = new Set(servers.map(sessionKey));
    for (const session of voiceBefore.keys()) if (!current.has(session)) voiceBefore.delete(session);
  }, [servers, voiceBefore]);
  const listeners = useRef<Listeners>(new Map()).current;
  const sockets = useRef<Sockets>(new Map()).current;
  const [inCall, setInCall] = useState<string>();
  const savedNow = useRef(servers);
  savedNow.current = servers;

  useEffect(() => {
    const sub = onInFront(setActive);
    // A change since the first render was not heard.
    setActive(isInFront());
    return () => sub.remove();
  }, []);

  return (
    <ListenersContext.Provider value={listeners}>
      <SavedNowContext.Provider value={savedNow}>
        <SocketsContext.Provider value={sockets}>
          <InCallContext.Provider value={setInCall}>
            <VoiceContext.Provider value={voice}>
              <PresenceContext.Provider value={presence}>
                {servers
                  .filter((server) => active || server.id === inCall)
                  .map((server) => (
                    <ServerSocket
                      key={sessionKey(server)}
                      server={server}
                      listeners={listeners}
                      sockets={sockets}
                      inCall={server.id === inCall}
                      voice={voice}
                      voiceBefore={voiceBefore}
                      presence={presence}
                      typing={typing}
                    />
                  ))}
                <TypingContext.Provider value={typing}>{children}</TypingContext.Provider>
              </PresenceContext.Provider>
            </VoiceContext.Provider>
          </InCallContext.Provider>
        </SocketsContext.Provider>
      </SavedNowContext.Provider>
    </ListenersContext.Provider>
  );
}

// One server's socket, for as long as this is mounted. Keyed by session, so
// a server added or forgotten touches no other server's socket, and a new
// sign-in replaces this one, which may be another account's. React runs every
// effect's cleanup in a commit before any new effect, so the old socket is
// closed and its rosters cleared before the new session's stack subscribes,
// and nothing it sent can reach them. Switching servers reorders the list,
// which moves this and changes nothing.
function ServerSocket({
  server,
  listeners,
  sockets,
  inCall,
  voice,
  voiceBefore,
  presence,
  typing,
}: {
  server: SavedServer;
  listeners: Listeners;
  sockets: Sockets;
  inCall: boolean;
  voice: RosterStore<VoiceRoster>;
  voiceBefore: Map<string, VoiceRoster>;
  presence: RosterStore<PresenceRoster>;
  typing: RosterStore<TypingHints>;
}) {
  const { id, origin } = server;
  const session = sessionKey(server);
  // Read at each active report, so a call starting or ending leaves the
  // socket alone.
  const inCallNow = useRef(inCall);
  inCallNow.current = inCall;
  useEffect(() => {
    const hints = typingHints(typing, id);
    const clear = () => {
      voice.set(id, undefined);
      presence.set(id, undefined);
      hints.clear();
    };
    // Whether the person is here, told to this server alone. It sends
    // only once the socket below has opened, or on a later change of
    // AppState, so never before that is assigned.
    const here = reportActive((event) => socket.send(event), () => inCallNow.current);
    const zone = reportTimeZone((timeZone) => sendTimeZone(id, origin, timeZone));
    const socket = openRealtime(
      origin,
      () => sessionToken(id),
      (event) => {
        // The session has ended and this socket has stopped for good, so
        // it has nothing more to report.
        if (event.payload.case === "credentialRevoked") {
          here.stop();
          zone.stop();
        }
        const roster = applyVoiceEvent(voice.get(id), event, voiceBefore.get(session));
        if (roster) voiceBefore.set(session, roster);
        voice.set(id, roster);
        presence.set(id, applyPresenceEvent(presence.get(id), event));
        hints.heard(event);
        for (const listener of listeners.get(id) ?? []) listener(event);
      },
      clear,
      () => {
        here.opened();
        zone.opened();
      },
    );
    sockets.set(id, socket);
    return () => {
      if (sockets.get(id) === socket) sockets.delete(id);
      here.stop();
      zone.stop();
      socket.close();
      // A closed socket says nothing more, so its rosters are cleared here.
      clear();
    };
  }, [id, origin, session, listeners, sockets, voice, voiceBefore, presence, typing]);
  return null;
}

// Hands onEvent every event from a server's socket while the calling
// screen is mounted. Ready counts too: it follows a reconnect, after
// which anything loaded before may have missed something. So does
// CredentialRevoked: the session has ended and the socket has stopped.
export function useServerEvents(serverId: string, onEvent: Listener) {
  const subscribe = useEventSubscription();
  const latest = useRef(onEvent);
  latest.current = onEvent;
  useEffect(() => subscribe(serverId, (event) => latest.current(event)), [subscribe, serverId]);
}

// The same outside a component's lifetime: what listens for as long as
// it needs (a channel's log, which more than one screen holds) subscribes
// with this and is handed the way to stop.
export function useEventSubscription(): Subscribe {
  const listeners = useContext(ListenersContext);
  return useCallback(
    (serverId: string, listener: Listener) => {
      const forServer = listeners.get(serverId) ?? new Set<Listener>();
      listeners.set(serverId, forServer);
      forServer.add(listener);
      return () => {
        forServer.delete(listener);
      };
    },
    [listeners],
  );
}

// Hands a server's listeners an event as its socket would, for what
// this device knows without being told: the reader's own leave of a
// channel, whose event may be late or lost. The rosters kept here
// don't hear it. The server's own may arrive as well, before or after,
// so only an event every listener takes twice without harm is told
// this way. It is one session's: told for a session that is no longer
// its server's (signed in to again meanwhile, perhaps as someone else,
// under the same server ID), nothing is told and the answer is false,
// for the caller to leave that server's other state alone too.
export function useLocalEvent(): (server: SavedServer, event: ServerEvent) => boolean {
  const listeners = useContext(ListenersContext);
  const savedNow = useContext(SavedNowContext);
  return useCallback(
    (server: SavedServer, event: ServerEvent) => {
      if (!sessionLives(savedNow.current, server)) return false;
      for (const listener of [...(listeners.get(server.id) ?? [])]) listener(event);
      return true;
    },
    [listeners, savedNow],
  );
}

// Tells a server something over its socket (voice state), best effort:
// dropped while that socket is not open.
export function useSendClientEvent(): (serverId: string, event: ClientEventInit) => void {
  const sockets = useContext(SocketsContext);
  return useCallback((serverId: string, event: ClientEventInit) => sockets.get(serverId)?.send(event), [sockets]);
}

// Marks the server a voice call is on, while it is, so its socket stays
// open in the background and says the person is here even while the app is
// not in front (activeReport.ts). The app has one call, and one caller.
export function useInCallOn(serverId: string | undefined) {
  const setInCall = useContext(InCallContext);
  useEffect(() => setInCall(serverId), [setInCall, serverId]);
}

// Who is in voice on a server, or undefined while that isn't known.
export function useVoiceRoster(serverId: string): VoiceRoster | undefined {
  const store = useContext(VoiceContext);
  return useSyncExternalStore(store.subscribe, () => store.get(serverId));
}

// Whether someone on a server is online, on do not disturb, or online only
// in a mobile app, or undefined while that isn't known: the socket is not
// connected, or has not said yet. Anyone who shares a space with this
// account can be asked about; anyone else reads as offline. Re-renders the
// caller only when this answer changes, not for anyone else or any other server.
export function usePresence(serverId: string, userId: string | undefined): Presence | undefined {
  const store = useContext(PresenceContext);
  return useSyncExternalStore(store.subscribe, () => presenceOf(store.get(serverId), userId));
}

// Everyone online on a server, for a screen that sorts people by it (the
// Members screen), or undefined while that isn't known. Re-renders the
// caller whenever anyone on that server comes, goes or changes.
export function usePresenceRoster(serverId: string): PresenceRoster | undefined {
  const store = useContext(PresenceContext);
  return useSyncExternalStore(store.subscribe, () => store.get(serverId));
}

// Who is typing in a channel or a conversation, or with threadRootId in
// that thread alone, by user ID (core/typing.ts), or undefined for
// nobody. Re-renders the caller only for typing there.
export function useTyping(serverId: string, channelId: string, threadRootId?: string): TypingHints[string] | undefined {
  const store = useContext(TypingContext);
  const key = typingKey(channelId, threadRootId);
  return useSyncExternalStore(store.subscribe, () => store.get(serverId)?.[key]);
}
