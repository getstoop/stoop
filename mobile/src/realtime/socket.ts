import { create, fromBinary, type MessageInitShape, toBinary } from "@bufbuild/protobuf";
import {
  ClientEventSchema,
  CredentialRevokedSchema,
  type ServerEvent,
  ServerEventSchema,
} from "@stoop/gen/stoop/realtime/v1/realtime_pb";
import { noteEmailHeld, onEmailReleased } from "../api/emailHeld";
import { sessionStanding } from "../api/me";

// One server's realtime socket (docs/architecture/realtime.md), reopened
// after a backoff when it drops, as web's is (web/src/api/ws.ts): binary
// ServerEvent frames. It opens as a mobile app (/ws?client=mobile), so
// someone with only this socket open shows as online on mobile, and
// carries the session as a bearer token, as every call from the app does.

const MAX_BACKOFF_MS = 15_000;

// The gateway's close code when the session the socket was opened with
// has ended: signed out, revoked or expired. That session will never work
// again, so this socket stops. A new sign-in replaces it (RealtimeProvider).
const CLOSE_SESSION_ENDED = 4001;

// The gateway's close code when the account is held for a confirmed email
// address (internal/realtime/credential.go). A new dial is refused (403)
// until it isn't, so the socket waits, without dialing, for the email step
// (src/email/EmailGated.tsx) to find the account let go (api/emailHeld.ts).
const CLOSE_EMAIL_REQUIRED = 4002;

// A session that ended while no socket was open is refused at the upgrade
// (HTTP 401), which React Native reports as an ordinary close, the same as
// a server that is down. So a dial that never opened asks the server, by a
// request that says either way (sessionStanding), and only the server's own
// Unauthenticated counts. The same request finds an account held for an
// email address, whose dials are refused (403) the same way. An outage answers that too, so it is asked
// sparingly: at once on a socket's first dial, which is how a session already
// over is found on coming back to the app; after a drop, only if the server
// still refuses well past a restart; and then no more often than this, a small
// share of the dials going on at MAX_BACKOFF_MS anyway. The dials keep their
// own schedule meanwhile.
const CHECK_AFTER_DROP_MS = 30_000;
const CHECK_EVERY_MS = 5 * 60_000;

// A socket can die without a close: while the app holds it (in front, on
// the app switcher, or in the background with a call on its server, see
// RealtimeProvider), the network can go silently (a move between Wi-Fi and
// cellular, a dead spot) and leave it "open" with nothing coming.
// The gateway pings a mobile socket every 30 s, so one that has heard nothing
// at all for this long since it opened is given up and dialled again. Clock
// time, read every WATCH_EVERY_MS, so a stretch in which no timer ran still
// counts at the next look.
export const SILENT_FOR_MS = 70_000;
export const WATCH_EVERY_MS = 5_000;

// React Native's WebSocket takes headers as a third argument, which the
// DOM typings this app compiles against don't know.
const NativeWebSocket = WebSocket as unknown as new (
  url: string,
  protocols: null,
  options: { headers: Record<string, string> },
) => WebSocket;

export type ClientEventInit = MessageInitShape<typeof ClientEventSchema>;

export type Realtime = {
  close: () => void;
  // Best effort, as web's sendClientEvent: dropped while the socket is
  // not open.
  send: (event: ClientEventInit) => void;
};

export function openRealtime(
  origin: string,
  // Read on every attempt rather than held in memory. Null says no session
  // is kept, and the socket stops. A read that fails says nothing either
  // way (the keychain is closed while the phone is locked, which a socket
  // kept open for a call can meet), so it is tried again as a dial that
  // dropped is.
  token: () => Promise<string | null>,
  // Every event from the server but a ping, and a CredentialRevoked of
  // this socket's own once it has learned, however it learned, that its
  // session has ended, after which it stops.
  onEvent: (event: ServerEvent) => void,
  // Each time the socket closes while still wanted, or is given up as
  // silent and dialled again at once: what it said may be out of date
  // until the next Ready. Neither this nor onEvent is called once close()
  // has been, so a socket being replaced can't speak over its replacement.
  onClose: () => void,
  // Each time a socket opens, from then on able to send.
  onOpen: () => void = () => {},
): Realtime {
  let socket: WebSocket | null = null;
  let closed = false;
  let attempts = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let checkAt = 0;
  // How many sockets have opened: one since a check began has its own answer.
  let opens = 0;
  // Set while held for an email address: stops waiting for the release.
  let waiting: (() => void) | null = null;
  // Bumped when the dial under way is given up, so that one can't open later.
  let dial = 0;
  // When the open socket opened or last had a frame, and the look for
  // silence on it.
  let heardAt = 0;
  let watch: ReturnType<typeof setInterval> | undefined;

  const unwatch = () => {
    clearInterval(watch);
    watch = undefined;
  };

  const stop = () => {
    closed = true;
    clearTimeout(timer);
    unwatch();
    waiting?.();
    waiting = null;
    socket?.close();
  };

  // Gives up the dial under way or waiting on its backoff, if any.
  const dropDial = () => {
    dial += 1;
    clearTimeout(timer);
    unwatch();
    const dialing = socket;
    socket = null;
    if (dialing) {
      dialing.onopen = null;
      dialing.onmessage = null;
      dialing.onclose = null;
      dialing.close();
    }
  };

  const held = () => {
    dropDial();
    if (waiting) return;
    waiting = onEmailReleased(origin, () => {
      waiting?.();
      waiting = null;
      attempts = 0;
      checkAt = 0;
      if (!closed) connect();
    });
    noteEmailHeld(origin);
  };

  const ended = () => {
    stop();
    onEvent(create(ServerEventSchema, { payload: { case: "credentialRevoked", value: create(CredentialRevokedSchema) } }));
  };

  // A socket gone silent is given up as one that closed would be, but at
  // once: its handlers go first, so a late close from it is nobody's.
  const silent = () => {
    dropDial();
    onClose();
    checkAt = Date.now() + CHECK_AFTER_DROP_MS;
    connect();
  };

  // A socket that opened while this was out has been let in since, and is
  // told itself should that stop being so (a 4001 or a 4002).
  const check = async (session: string) => {
    const opensBefore = opens;
    const standing = await sessionStanding(origin, session);
    if (closed || opens !== opensBefore) return;
    if (standing === "over") ended();
    else if (standing === "held") held();
  };

  const redial = () => {
    const backoff = Math.min(1000 * 2 ** attempts, MAX_BACKOFF_MS);
    attempts += 1;
    timer = setTimeout(connect, backoff);
  };

  const connect = async () => {
    const mine = dial;
    const read = await token().then(
      (session) => ({ session }),
      () => null,
    );
    if (closed || waiting || mine !== dial) return;
    if (!read) {
      redial();
      return;
    }
    const { session } = read;
    if (!session) return;
    const url = `${origin.replace(/^http/, "ws")}/ws?client=mobile`;
    socket = new NativeWebSocket(url, null, { headers: { Authorization: `Bearer ${session}` } });
    socket.binaryType = "arraybuffer";
    let opened = false;
    socket.onopen = () => {
      opened = true;
      opens += 1;
      attempts = 0;
      if (closed) return;
      heardAt = Date.now();
      watch = setInterval(() => {
        if (Date.now() - heardAt >= SILENT_FOR_MS) silent();
      }, WATCH_EVERY_MS);
      onOpen();
    };
    socket.onmessage = (e: MessageEvent<ArrayBuffer>) => {
      if (closed) return;
      heardAt = Date.now();
      const event = fromBinary(ServerEventSchema, new Uint8Array(e.data));
      if (event.payload.case !== "ping") onEvent(event);
    };
    socket.onclose = (e: CloseEvent) => {
      socket = null;
      unwatch();
      if (closed) return;
      onClose();
      if (e.code === CLOSE_SESSION_ENDED) {
        ended();
        return;
      }
      if (e.code === CLOSE_EMAIL_REQUIRED) {
        held();
        return;
      }
      if (waiting) return;
      const now = Date.now();
      if (opened) {
        checkAt = now + CHECK_AFTER_DROP_MS;
      } else if (now >= checkAt) {
        checkAt = now + CHECK_EVERY_MS;
        void check(session);
      }
      redial();
    };
  };

  const send = (event: ClientEventInit) => {
    if (closed || socket?.readyState !== WebSocket.OPEN) return;
    socket.send(toBinary(ClientEventSchema, create(ClientEventSchema, event)));
  };

  connect();
  return { close: stop, send };
}
