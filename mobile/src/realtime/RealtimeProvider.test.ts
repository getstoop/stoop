import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import {
  ClientEventSchema,
  PingSchema,
  PresenceChangedSchema,
  ReadySchema,
  type ServerEvent,
  ServerEventSchema,
  UserPresenceSchema,
  UserTypingSchema,
  VoiceParticipantSchema,
} from "@stoop/gen/stoop/realtime/v1/realtime_pb";
import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SavedServer } from "../api/servers";

// The real provider and the real socket, with only WebSocket, the keychain
// and React Native faked. A sign-in to a saved server may be another
// account's, so what is asserted here is what keeps the first account's
// events away from it: the order of a commit, which only React can answer.
// It renders with web's react-dom, the one renderer the tests have, into a
// stub element, so it runs in node with no browser or new dependency.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { keychain, saved, app, android, sendTimeZone } = vi.hoisted(() => ({
  sendTimeZone: vi.fn(),
  keychain: new Map<string, string>(),
  saved: { list: [] as SavedServer[] },
  app: { state: "active", listeners: new Set<(state: string) => void>() },
  // The Android app's activity, for the tests that are on Android.
  android: { on: false, started: true, listeners: new Set<(event: { inFront: boolean }) => void>() },
}));
const native = {
  isInFront: () => android.started,
  addListener: (_event: string, listener: (event: { inFront: boolean }) => void) => {
    android.listeners.add(listener);
    return { remove: () => android.listeners.delete(listener) };
  },
};
vi.mock("../../modules/stoop-call-service", () => ({
  get callService() {
    return android.on ? native : null;
  },
}));
vi.mock("react-native", () => ({
  AppState: {
    get currentState() {
      return app.state;
    },
    addEventListener: (_type: string, listener: (state: string) => void) => {
      app.listeners.add(listener);
      return { remove: () => app.listeners.delete(listener) };
    },
  },
}));
vi.mock("../api/servers", () => ({ sessionToken: (id: string) => Promise.resolve(keychain.get(id) ?? null) }));
vi.mock("../servers", () => ({ useServers: () => ({ servers: saved.list }) }));
vi.mock("../api/timeZone", () => ({ sendTimeZone }));
vi.mock("@stoop/core/reminderForm", () => ({ deviceTimeZone: () => "Europe/Lisbon" }));

const log: string[] = [];

class FakeSocket {
  static opened: FakeSocket[] = [];
  static OPEN = 1;
  readyState = 0;
  bearer: string;
  onopen?: () => void;
  onmessage?: (event: { data: ArrayBuffer }) => void;
  onclose?: (event: { code: number }) => void;
  constructor(_url: string, _protocols: null, options: { headers: Record<string, string> }) {
    this.bearer = options.headers.Authorization;
    log.push(`dial ${this.bearer}`);
    FakeSocket.opened.push(this);
  }
  close() {
    log.push(`close ${this.bearer}`);
  }
  say(event: ServerEvent) {
    this.onmessage?.({ data: toBinary(ServerEventSchema, event).slice().buffer });
  }
  open() {
    this.readyState = FakeSocket.OPEN;
    this.onopen?.();
  }
  // What the app has told the server over this socket, by kind.
  sent: string[] = [];
  send(frame: Uint8Array) {
    this.sent.push(fromBinary(ClientEventSchema, frame).payload.case ?? "");
  }
}
vi.stubGlobal("WebSocket", FakeSocket);
// What the socket asks after a dial that never opened: the keychain's token
// that is over on this server, by bearer, and everything else out of reach.
const over = new Set<string>();
// What the answer waits on, for a test that needs it still out.
let answerWhen = Promise.resolve();
vi.stubGlobal("fetch", async (_input: RequestInfo | URL, init?: RequestInit) => {
  await answerWhen;
  if (!over.has(new Headers(init?.headers).get("Authorization") ?? "")) {
    throw new TypeError("Network request failed");
  }
  return new Response(JSON.stringify({ code: "unauthenticated", message: "authentication required" }), {
    status: 401,
    headers: { "Content-Type": "application/json" },
  });
});
// react-dom looks for a window as it loads, and for this much of an element
// to render into. The tree draws nothing, so nothing else is asked of them.
vi.stubGlobal("window", {});
const {
  default: RealtimeProvider,
  useInCallOn,
  usePresence,
  useServerEvents,
  useTyping,
  useVoiceRoster,
} = await import("./RealtimeProvider");
const { REPORT_EVERY_MS } = await import("./activeReport");
const { SILENT_FOR_MS } = await import("./socket");
const { sessionKey } = await import("../servers/sessionKey");

const ignore = () => {};
const container = {
  nodeType: 1,
  tagName: "DIV",
  addEventListener: ignore,
  removeEventListener: ignore,
  ownerDocument: {
    addEventListener: ignore,
    removeEventListener: ignore,
    defaultView: { document: {}, HTMLIFrameElement: class {} },
  },
} as unknown as Element;

const ALPHA: SavedServer = { id: "aaaaaa", origin: "https://a.example", name: "A", session: 1 };
const BETA: SavedServer = { id: "bbbbbb", origin: "https://b.example", name: "B", session: 1 };
const GAMMA: SavedServer = { id: "cccccc", origin: "https://c.example", name: "C", session: 1 };

const ready = (...userIds: string[]): ServerEvent =>
  create(ServerEventSchema, {
    payload: {
      case: "ready",
      value: create(ReadySchema, {
        presences: userIds.map((userId) => create(UserPresenceSchema, { userId })),
        voiceParticipants: userIds.map((userId) => create(VoiceParticipantSchema, { userId, channelId: "room" })),
      }),
    },
  });
const ping = create(ServerEventSchema, { payload: { case: "ping", value: create(PingSchema) } });
const PING_EVERY_MS = 30_000;
const offline = (userId: string): ServerEvent =>
  create(ServerEventSchema, {
    payload: { case: "presenceChanged", value: create(PresenceChangedSchema, { userId, online: false }) },
  });
const types = (userId: string, channelId: string, threadRootId = ""): ServerEvent =>
  create(ServerEventSchema, {
    payload: { case: "userTyping", value: create(UserTypingSchema, { userId, channelId, threadRootId }) },
  });

// What the first server's stack hears, marked with the session it is on.
const heard: string[] = [];
function Stack() {
  const server = saved.list.find((held) => held.id === ALPHA.id);
  return server ? createElement(Session, { key: sessionKey(server), server }) : null;
}
function Session({ server }: { server: SavedServer }) {
  useServerEvents(server.id, (event) => heard.push(`${sessionKey(server)} ${event.payload.case}`));
  useEffect(() => {
    log.push(`subscribe ${sessionKey(server)}`);
  }, [server]);
  return null;
}

// What one screen on each server reads about sam, and how often it has drawn.
const dots: Record<string, { online: boolean } | undefined> = {};
const voices: Record<string, object | undefined> = {};
// Who is typing in the channel "general" on each server, and in its thread "root".
const typists: Record<string, { channel: string[]; thread: string[] }> = {};
const draws: Record<string, number> = {};
function Sam({ serverId }: { serverId: string }) {
  dots[serverId] = usePresence(serverId, "sam");
  voices[serverId] = useVoiceRoster(serverId);
  typists[serverId] = {
    channel: Object.keys(useTyping(serverId, "general") ?? {}),
    thread: Object.keys(useTyping(serverId, "general", "root") ?? {}),
  };
  draws[serverId] = (draws[serverId] ?? 0) + 1;
  return null;
}

// A voice call on a server, while this is drawn.
const calling: { serverId?: string } = {};
function Call() {
  useInCallOn(calling.serverId);
  return null;
}

const on = (bearer: string) => FakeSocket.opened.findLast((socket) => socket.bearer === `Bearer ${bearer}`);
const speak = (bearer: string, event: ServerEvent) => act(async () => on(bearer)?.say(event));
const keep = (server: SavedServer, token: string) => keychain.set(server.id, token);

describe("RealtimeProvider", () => {
  let root: Root;
  const draw = (...servers: SavedServer[]) => {
    saved.list = servers;
    return act(async () => {
      root.render(
        createElement(
          RealtimeProvider,
          null,
          createElement(Stack),
          createElement(Sam, { serverId: ALPHA.id }),
          createElement(Sam, { serverId: BETA.id }),
          createElement(Call),
        ),
      );
    });
  };
  const appGoes = (state: string) =>
    act(async () => {
      app.state = state;
      for (const listener of app.listeners) listener(state);
    });

  beforeEach(() => {
    log.length = 0;
    heard.length = 0;
    over.clear();
    keychain.clear();
    FakeSocket.opened = [];
    app.state = "active";
    android.on = false;
    calling.serverId = undefined;
    sendTimeZone.mockReset();
    sendTimeZone.mockResolvedValue(undefined);
    root = createRoot(container);
    keep(ALPHA, "one");
    keep(BETA, "two");
  });
  afterEach(async () => {
    await act(async () => root.unmount());
  });

  describe("on a new sign-in to a saved server", () => {
    it("closes that socket before the new stack subscribes, then opens one on the new token", async () => {
      await draw(ALPHA, BETA);
      log.length = 0;
      keep(ALPHA, "three");
      await draw({ ...ALPHA, session: 2 }, BETA);
      expect(log).toEqual(["close Bearer one", "subscribe aaaaaa/2", "dial Bearer three"]);
    });

    it("lets nothing from the old socket reach the new session", async () => {
      await draw(ALPHA, BETA);
      await speak("one", ready("sam"));
      const old = on("one");
      heard.length = 0;
      keep(ALPHA, "three");
      await draw({ ...ALPHA, session: 2 }, BETA);
      await act(async () => {
        old?.say(ready("sam"));
        old?.say(offline("june"));
        old?.onclose?.({ code: 1000 });
      });
      expect(heard).toEqual([]);
      expect(dots[ALPHA.id]).toBeUndefined();

      await speak("three", ready("sam"));
      expect(heard).toEqual(["aaaaaa/2 ready"]);
      expect(dots[ALPHA.id]).toMatchObject({ online: true });
    });

    it("clears that server's rosters and leaves another's", async () => {
      await draw(ALPHA, BETA);
      await speak("one", ready("sam"));
      await speak("two", ready("sam"));
      keep(ALPHA, "three");
      await draw({ ...ALPHA, session: 2 }, BETA);
      expect(dots[ALPHA.id]).toBeUndefined();
      expect(voices[ALPHA.id]).toBeUndefined();
      expect(dots[BETA.id]).toMatchObject({ online: true });
      expect(voices[BETA.id]).toBeDefined();
    });
  });

  describe("when a session ends", () => {
    const refuse = (bearer: string) => act(async () => on(bearer)?.onclose?.({ code: 1006 }));

    it("tells that server's screens on a 4001, and no other server's", async () => {
      await draw(ALPHA, BETA);
      await speak("two", ready("sam"));
      await act(async () => on("one")?.onclose?.({ code: 4001 }));
      expect(heard).toEqual(["aaaaaa/1 credentialRevoked"]);
      expect(dots[BETA.id]).toMatchObject({ online: true });
    });

    it("tells them when the server refuses the dial and then says Unauthenticated", async () => {
      await draw(ALPHA, BETA);
      over.add("Bearer one");
      await refuse("one");
      expect(heard).toEqual(["aaaaaa/1 credentialRevoked"]);
      expect(dots[ALPHA.id]).toBeUndefined();
      expect(voices[ALPHA.id]).toBeUndefined();
    });

    it("tells them nothing when the server can't be reached", async () => {
      await draw(ALPHA, BETA);
      await refuse("one");
      expect(heard).toEqual([]);
    });

    it("dials once and stops on coming back to the app", async () => {
      await draw(ALPHA, BETA);
      await appGoes("background");
      over.add("Bearer one");
      heard.length = 0;
      log.length = 0;
      await appGoes("active");
      await refuse("one");
      expect(heard).toEqual(["aaaaaa/1 credentialRevoked"]);
      expect(log.filter((line) => line === "dial Bearer one")).toHaveLength(1);
    });

    it("leaves a new sign-in's stack alone, and opens a socket for it", async () => {
      await draw(ALPHA, BETA);
      over.add("Bearer one");
      await refuse("one");
      heard.length = 0;
      log.length = 0;
      keep(ALPHA, "three");
      await draw({ ...ALPHA, session: 2 }, BETA);
      expect(log).toEqual(["subscribe aaaaaa/2", "dial Bearer three"]);
      await speak("three", ready("sam"));
      expect(heard).toEqual(["aaaaaa/2 ready"]);
    });

    it("says nothing to a new sign-in about the session it replaced", async () => {
      await draw(ALPHA, BETA);
      const old = on("one");
      over.add("Bearer one");
      let answer = () => {};
      answerWhen = new Promise((resolve) => {
        answer = resolve;
      });
      await act(async () => old?.onclose?.({ code: 1006 }));
      keep(ALPHA, "three");
      await draw({ ...ALPHA, session: 2 }, BETA);
      await act(async () => {
        answer();
        old?.onclose?.({ code: 4001 });
      });
      answerWhen = Promise.resolve();
      expect(heard).toEqual([]);
    });
  });

  it("touches no other socket or roster when a server is added or forgotten", async () => {
    keep(GAMMA, "three");
    await draw(ALPHA, BETA);
    await speak("one", ready("sam"));
    await speak("two", ready("sam"));
    log.length = 0;
    await draw(ALPHA, BETA, GAMMA);
    expect(log).toEqual(["dial Bearer three"]);
    log.length = 0;
    await draw(ALPHA, GAMMA);
    expect(log).toEqual(["close Bearer two"]);
    expect(dots[ALPHA.id]).toMatchObject({ online: true });
    expect(dots[BETA.id]).toBeUndefined();
  });

  it("does nothing when switching servers reorders the list", async () => {
    await draw(ALPHA, BETA);
    log.length = 0;
    await draw(BETA, ALPHA);
    expect(log).toEqual([]);
  });

  it("clears one server's rosters when its socket drops", async () => {
    await draw(ALPHA, BETA);
    await speak("one", ready("sam"));
    await speak("two", ready("sam"));
    await act(async () => on("one")?.onclose?.({ code: 1006 }));
    expect(dots[ALPHA.id]).toBeUndefined();
    expect(voices[ALPHA.id]).toBeUndefined();
    expect(dots[BETA.id]).toMatchObject({ online: true });
    expect(voices[BETA.id]).toBeDefined();
  });

  // As after a drop: the next Ready is what has a call say where it is.
  it("clears one server's rosters when its socket goes silent, and hears the next socket's Ready", async () => {
    vi.useFakeTimers();
    try {
      await draw(ALPHA, BETA);
      // Only the first opens, so only it is watched for silence.
      await act(async () => on("one")?.open());
      await speak("one", ready("sam"));
      await speak("two", ready("sam"));
      heard.length = 0;
      await act(async () => vi.advanceTimersByTimeAsync(SILENT_FOR_MS));
      expect(FakeSocket.opened.filter((socket) => socket.bearer === "Bearer one")).toHaveLength(2);
      expect(dots[ALPHA.id]).toBeUndefined();
      expect(dots[BETA.id]).toMatchObject({ online: true });
      await speak("one", ready("sam"));
      expect(dots[ALPHA.id]).toMatchObject({ online: true });
      expect(heard).toEqual([`${sessionKey(ALPHA)} ready`]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("answers for the server asked about, and draws only for a change to that answer", async () => {
    await draw(ALPHA, BETA);
    await speak("one", ready("sam"));
    await speak("two", ready("june"));
    expect(dots[ALPHA.id]).toMatchObject({ online: true });
    expect(dots[BETA.id]).toMatchObject({ online: false });

    const drawn = draws[ALPHA.id];
    await speak("two", offline("june"));
    await speak("one", offline("june"));
    expect(draws[ALPHA.id]).toBe(drawn);
    await speak("one", offline("sam"));
    expect(draws[ALPHA.id]).toBe(drawn + 1);
    expect(dots[ALPHA.id]).toMatchObject({ online: false });
  });

  it("says who is typing on the server and in the place asked about, until its socket drops", async () => {
    await draw(ALPHA, BETA);
    await speak("one", types("sam", "general"));
    await speak("one", types("june", "general", "root"));
    await speak("one", types("june", "elsewhere"));
    expect(typists[ALPHA.id]).toEqual({ channel: ["sam"], thread: ["june"] });
    expect(typists[BETA.id]).toEqual({ channel: [], thread: [] });
    await act(async () => on("one")?.onclose?.({ code: 1006 }));
    expect(typists[ALPHA.id]).toEqual({ channel: [], thread: [] });
  });

  it("closes every socket and clears every roster in the background, with no call, and only there", async () => {
    await draw(ALPHA, BETA);
    await speak("one", ready("sam"));
    log.length = 0;
    await appGoes("inactive");
    expect(log).toEqual([]);
    expect(dots[ALPHA.id]).toMatchObject({ online: true });
    await appGoes("background");
    expect(log).toEqual(["close Bearer one", "close Bearer two"]);
    expect(dots[ALPHA.id]).toBeUndefined();
    log.length = 0;
    await appGoes("active");
    expect(log).toEqual(["dial Bearer one", "dial Bearer two"]);
  });

  describe("on Android", () => {
    const activity = (started: boolean) =>
      act(async () => {
        android.started = started;
        for (const listener of android.listeners) listener({ inFront: started });
      });
    beforeEach(() => {
      android.on = true;
      android.started = true;
    });

    it("closes every socket when the activity stops, and none when it only pauses", async () => {
      await draw(ALPHA, BETA);
      log.length = 0;
      await appGoes("background");
      await appGoes("active");
      expect(log).toEqual([]);
      await appGoes("background");
      await activity(false);
      expect(log).toEqual(["close Bearer one", "close Bearer two"]);
      log.length = 0;
      await activity(true);
      expect(log).toEqual(["dial Bearer one", "dial Bearer two"]);
    });

    it("opens none when it loads with the app not in front, until it is", async () => {
      app.state = "background";
      android.started = false;
      await draw(ALPHA, BETA);
      expect(FakeSocket.opened).toEqual([]);
      log.length = 0;
      await activity(true);
      expect(log).toEqual(["dial Bearer one", "dial Bearer two"]);
    });
  });

  describe("in a call", () => {
    const calls = async (server?: SavedServer) => {
      calling.serverId = server?.id;
      await draw(ALPHA, BETA);
    };

    it("touches no socket as the call starts, moves or ends in front", async () => {
      await draw(ALPHA, BETA);
      log.length = 0;
      await calls(ALPHA);
      await calls(BETA);
      await calls();
      expect(log).toEqual([]);
    });

    it("keeps that server's socket and rosters in the background, and closes the others", async () => {
      await calls(ALPHA);
      await speak("one", ready("sam"));
      await speak("two", ready("sam"));
      log.length = 0;
      await appGoes("background");
      expect(log).toEqual(["close Bearer two"]);
      expect(voices[ALPHA.id]).toBeDefined();
      expect(voices[BETA.id]).toBeUndefined();
      heard.length = 0;
      await speak("one", offline("sam"));
      expect(heard).toEqual(["aaaaaa/1 presenceChanged"]);
      log.length = 0;
      await appGoes("active");
      expect(log).toEqual(["dial Bearer two"]);
    });

    it("closes that socket too when the call ends in the background", async () => {
      await calls(ALPHA);
      await appGoes("background");
      log.length = 0;
      await calls();
      expect(log).toEqual(["close Bearer one"]);
      expect(voices[ALPHA.id]).toBeUndefined();
    });
  });

  describe("the active report", () => {
    const opens = (bearer: string) => act(async () => on(bearer)?.open());
    const sent = (bearer: string) => on(bearer)?.sent.filter((kind) => kind === "active").length ?? 0;
    // Time passing as the server pings every open socket, so none goes silent.
    const wait = (ms: number) =>
      act(async () => {
        for (let left = ms; left > 0; left -= PING_EVERY_MS) {
          for (const socket of FakeSocket.opened) if (socket.readyState === FakeSocket.OPEN) socket.say(ping);
          await vi.advanceTimersByTimeAsync(Math.min(left, PING_EVERY_MS));
        }
      });
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it("goes over each socket as it opens in front, then once a minute", async () => {
      await draw(ALPHA, BETA);
      await opens("one");
      expect(sent("one")).toBe(1);
      expect(sent("two")).toBe(0);
      await opens("two");
      await wait(REPORT_EVERY_MS);
      expect(sent("one")).toBe(2);
      expect(sent("two")).toBe(2);
    });

    it("stops while the app is not in front, and goes at once on its return", async () => {
      await draw(ALPHA, BETA);
      await opens("one");
      await appGoes("inactive");
      await wait(3 * REPORT_EVERY_MS);
      expect(sent("one")).toBe(1);
      await appGoes("active");
      expect(sent("one")).toBe(2);
    });

    it("goes on in a call on that server while the app is not in front", async () => {
      calling.serverId = ALPHA.id;
      await draw(ALPHA, BETA);
      await opens("one");
      await opens("two");
      await appGoes("inactive");
      await wait(2 * REPORT_EVERY_MS);
      expect(sent("one")).toBe(3);
      expect(sent("two")).toBe(1);
      calling.serverId = undefined;
      await draw(ALPHA, BETA);
      await wait(2 * REPORT_EVERY_MS);
      expect(sent("one")).toBe(3);
    });

    it("stops once the session has ended, though the server stays", async () => {
      await draw(ALPHA);
      await opens("one");
      const listening = app.listeners.size;
      await act(async () => on("one")?.onclose?.({ code: 4001 }));
      expect(vi.getTimerCount()).toBe(0);
      // Its active report's and its time zone report's.
      expect(app.listeners.size).toBe(listening - 2);
      await appGoes("inactive");
      await appGoes("active");
      expect(sent("one")).toBe(1);
    });

    it("leaves no timer behind a socket that closes", async () => {
      await draw(ALPHA, BETA);
      await opens("one");
      await opens("two");
      await draw(ALPHA);
      await wait(2 * REPORT_EVERY_MS);
      expect(sent("two")).toBe(1);
      await appGoes("background");
      expect(vi.getTimerCount()).toBe(0);
      await appGoes("active");
      await draw(ALPHA, BETA);
      await opens("one");
      await opens("two");
      // Each open socket's active report and its watch for silence.
      expect(vi.getTimerCount()).toBe(4);
      await act(async () => root.unmount());
      expect(vi.getTimerCount()).toBe(0);
      root = createRoot(container);
    });
  });

  describe("the time zone report", () => {
    const opens = (bearer: string) => act(async () => on(bearer)?.open());

    it("goes to each server as its socket opens, and again on a reopen", async () => {
      await draw(ALPHA, BETA);
      expect(sendTimeZone).not.toHaveBeenCalled();
      await opens("one");
      expect(sendTimeZone.mock.calls).toEqual([[ALPHA.id, ALPHA.origin, "Europe/Lisbon"]]);
      await opens("two");
      expect(sendTimeZone).toHaveBeenLastCalledWith(BETA.id, BETA.origin, "Europe/Lisbon");
      await appGoes("background");
      await appGoes("active");
      await opens("one");
      expect(sendTimeZone).toHaveBeenCalledTimes(3);
    });

    it("stops once the session has ended", async () => {
      sendTimeZone.mockRejectedValue(new Error("offline"));
      await draw(ALPHA);
      await opens("one");
      await act(async () => on("one")?.onclose?.({ code: 4001 }));
      await appGoes("inactive");
      await appGoes("active");
      expect(sendTimeZone).toHaveBeenCalledTimes(1);
    });
  });
});
