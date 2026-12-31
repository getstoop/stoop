import { fromBinary } from "@bufbuild/protobuf";
import { ClientEventSchema } from "@stoop/gen/stoop/realtime/v1/realtime_pb";
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SavedServer } from "../api/servers";
import type { Call, CallRoom, Connection, ConnectionEvents } from "./call";

// What going to the background does to a call and to the sockets under
// it, on each platform, and what Android's service is told: the real
// CallProvider in the real RealtimeProvider, with only WebSocket, the
// keychain, LiveKit, the service, the room's names and React Native
// faked. Rendered as RealtimeProvider's own test is.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const HOME: SavedServer = { id: "home", origin: "https://home.example", name: "Home", session: 1 };
const AWAY: SavedServer = { id: "away", origin: "https://away.example", name: "Away", session: 1 };
const porch: CallRoom = { serverId: HOME.id, spaceId: "space", channelId: "porch" };

const { app, phone, lk, service, activity, place } = vi.hoisted(() => ({
  app: { state: "active", listeners: new Set<(state: string) => void>() },
  phone: { OS: "ios", ask: async () => true },
  lk: { events: undefined as ConnectionEvents | undefined, land: async () => {}, cameras: [] as boolean[], closed: 0, close: async () => {} },
  // What the service was told, in order, and its Leave button.
  service: { log: [] as string[], start: async () => {}, leave: undefined as (() => void) | undefined },
  // Android's activity, started or stopped.
  activity: { started: true, listeners: new Set<(event: { inFront: boolean }) => void>() },
  // The name of the call's room, as it loads.
  place: { set: (_roomName: string) => {} },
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
  Platform: phone,
}));
vi.mock("@livekit/react-native-webrtc", () => ({ permissions: { request: () => phone.ask() } }));
vi.mock("./livekit", () => ({
  openConnection: (_origin: string, _room: CallRoom, events: ConnectionEvents): Connection => {
    lk.events = events;
    return {
      ready: lk.land(),
      userId: () => "me",
      setMuted: async () => {},
      setCamera: async (on) => {
        lk.cameras.push(on);
      },
      flipCamera: async () => {},
      chooseOutput: async () => {},
      showOutputPicker: () => {},
      close: async () => {
        lk.closed += 1;
        await lk.close();
      },
    };
  },
}));
const native = {
  addListener: (event: string, listener: (event?: unknown) => void) => {
    if (event === "onInFront") {
      activity.listeners.add(listener);
      return { remove: () => activity.listeners.delete(listener) };
    }
    service.leave = listener;
    return {
      remove: () => {
        service.leave = undefined;
      },
    };
  },
  isInFront: () => activity.started,
  describe: async (text: string) => void service.log.push(`describe ${text}`),
  start: () => {
    service.log.push("start");
    return service.start();
  },
  stop: async () => void service.log.push("stop"),
};
vi.mock("../../modules/stoop-call-service", () => ({
  get callService() {
    return phone.OS === "android" ? native : null;
  },
}));
vi.mock("./CallPlaceProvider", () => ({
  default: ({ children }: { children: unknown }) => children,
  useCallPlace: () => {
    const [roomName, setRoomName] = useState("");
    place.set = setRoomName;
    return { roomName };
  },
}));
vi.mock("../api/servers", () => ({ sessionToken: async (id: string) => id }));
vi.mock("../servers", () => ({ useServers: () => ({ servers: [HOME, AWAY] }) }));

// What happened over the sockets, in order, by server.
const log: string[] = [];
class FakeSocket {
  static OPEN = 1;
  readyState = 0;
  server: string;
  onopen?: () => void;
  constructor(_url: string, _protocols: null, options: { headers: Record<string, string> }) {
    this.server = options.headers.Authorization.replace("Bearer ", "");
    log.push(`dial ${this.server}`);
    queueMicrotask(() => {
      this.readyState = FakeSocket.OPEN;
      this.onopen?.();
    });
  }
  close() {
    log.push(`close ${this.server}`);
  }
  send(frame: Uint8Array) {
    const { payload } = fromBinary(ClientEventSchema, frame);
    if (payload.case !== "voiceState") return;
    log.push(`${this.server} ${payload.value.channelId || "left"}${payload.value.camera ? " camera" : ""}`);
  }
}
vi.stubGlobal("WebSocket", FakeSocket);
vi.stubGlobal("window", {});
const { default: RealtimeProvider } = await import("../realtime/RealtimeProvider");
const { default: CallProvider, useCall, useCallActions } = await import("./CallProvider");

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

let call: Call | null = null;
let actions: ReturnType<typeof useCallActions>;
function Screen() {
  call = useCall();
  actions = useCallActions();
  return null;
}

describe("the app going to the background in a call", () => {
  let root: Root;
  // React Native's AppState alone, which Android's says at a pause.
  const appStateSays = (state: string) =>
    act(async () => {
      app.state = state;
      for (const listener of app.listeners) listener(state);
    });
  // The app leaving the front or coming back: on Android its activity
  // stops or starts too.
  const appGoes = async (state: string) => {
    await appStateSays(state);
    const started = state !== "background";
    if (phone.OS !== "android" || started === activity.started) return;
    await act(async () => {
      activity.started = started;
      for (const listener of activity.listeners) listener({ inFront: started });
    });
  };
  const join = () => act(async () => void actions.join(porch));

  const draw = (os: string) => {
    phone.OS = os;
    root = createRoot(container);
    return act(async () =>
      root.render(createElement(RealtimeProvider, null, createElement(CallProvider, null, createElement(Screen)))),
    );
  };

  beforeEach(() => {
    app.state = "active";
    activity.started = true;
    phone.ask = async () => true;
    lk.land = async () => {};
    lk.cameras = [];
    lk.closed = 0;
    lk.close = async () => {};
    service.start = async () => {};
    service.log = [];
  });
  afterEach(async () => {
    await act(async () => root.unmount());
  });

  describe.each(["ios", "android"])("on %s", (os) => {
    beforeEach(() => draw(os));

    it("keeps the call and its server's socket, with the camera off", async () => {
      await join();
      await act(() => actions.toggleCamera());
      log.length = 0;
      await appGoes("inactive");
      expect(call).toMatchObject({ status: "connected", camera: true });
      expect(log).toEqual([]);
      await appGoes("background");
      expect(call).toMatchObject({ status: "connected", camera: false });
      expect(lk).toMatchObject({ cameras: [true, false], closed: 0 });
      expect(log).toEqual(["home porch", "close away"]);
      await appGoes("active");
      expect(call).toMatchObject({ status: "connected", camera: false });
    });

    it("closes that socket once the call is lost there", async () => {
      await join();
      await appGoes("background");
      log.length = 0;
      await act(async () => lk.events?.onDropped("lost"));
      expect(call).toMatchObject({ status: "failed", failure: "lost" });
      expect(log).toEqual(["home left", "close home"]);
    });

    it("closes that socket once a join fails there", async () => {
      let fail = () => {};
      lk.land = () =>
        new Promise<void>((_resolve, reject) => {
          fail = () => reject(new Error("no"));
        });
      await join();
      log.length = 0;
      await appGoes("background");
      expect(log).toEqual(["close away"]);
      await act(async () => fail());
      expect(call).toMatchObject({ status: "failed", failure: "connection" });
      expect(log).toEqual(["close away", "close home"]);
    });
  });

  it("leaves the camera and every socket alone when Android only pauses the app, as a notification's tap does", async () => {
    await draw("android");
    await join();
    await act(() => actions.toggleCamera());
    log.length = 0;
    await appStateSays("background");
    await appStateSays("active");
    expect(call).toMatchObject({ status: "connected", camera: true });
    expect(lk.cameras).toEqual([true]);
    expect(log).toEqual([]);
  });

  // Android's prompt is another activity over the app.
  it("turns the camera on when Android's prompt for it is answered, and off in the background after", async () => {
    await draw("android");
    await join();
    let answer = (_allowed: boolean) => {};
    phone.ask = () =>
      new Promise<boolean>((resolve) => {
        answer = resolve;
      });
    await act(async () => void actions.toggleCamera());
    log.length = 0;
    await appGoes("background");
    expect(call).toMatchObject({ status: "connected" });
    expect(log).toEqual(["close away"]);
    await appGoes("active");
    await act(async () => answer(true));
    expect(call).toMatchObject({ status: "connected", camera: true });
    expect(log).toEqual(["close away", "dial away", "home porch camera"]);
    await appGoes("background");
    expect(call).toMatchObject({ status: "connected", camera: false });
  });

  describe("under Android's service", () => {
    beforeEach(() => draw("android"));

    it("says what the call is, then starts once the microphone is allowed", async () => {
      let answer = (_allowed: boolean) => {};
      phone.ask = () =>
        new Promise<boolean>((resolve) => {
          answer = resolve;
        });
      await join();
      expect(service.log).toEqual(["describe Home"]);
      await act(async () => answer(true));
      expect(service.log).toEqual(["describe Home", "start"]);
    });

    it("doesn't start for a join refused the microphone", async () => {
      phone.ask = async () => false;
      await join();
      expect(service.log).toEqual(["describe Home"]);
    });

    it("follows the room's name as it loads and changes", async () => {
      await join();
      service.log.length = 0;
      await act(async () => place.set("Porch"));
      await act(async () => place.set("Back porch"));
      expect(service.log).toEqual(["describe Porch · Home", "describe Back porch · Home"]);
    });

    it("stops when the call is left, and starts again for the next room", async () => {
      await join();
      service.log.length = 0;
      await act(async () => void actions.join({ ...porch, channelId: "attic" }));
      expect(service.log).toEqual(["stop", "describe Home", "start"]);
      service.log.length = 0;
      await act(() => actions.leave());
      expect(service.log).toEqual(["stop"]);
    });

    it("stops when the call is lost, the account removed, or a join fails", async () => {
      await join();
      await act(async () => lk.events?.onDropped("lost"));
      expect(service.log).toEqual(["describe Home", "start", "stop"]);
      service.log.length = 0;
      await join();
      await act(async () => lk.events?.onDropped("removed"));
      expect(service.log).toEqual(["describe Home", "start", "stop"]);
      service.log.length = 0;
      lk.land = () => Promise.reject(new Error("no"));
      await join();
      expect(call).toMatchObject({ status: "failed", failure: "connection" });
      expect(service.log).toEqual(["describe Home", "start", "stop"]);
    });

    it("stops when the connection fails to close", async () => {
      lk.close = () => Promise.reject(new Error("no"));
      await join();
      await act(() => actions.leave());
      expect(service.log).toEqual(["describe Home", "start", "stop"]);
    });

    it("leaves the call when the service can't be started", async () => {
      service.start = () => Promise.reject(new Error("no"));
      await join();
      expect(call).toBeNull();
      expect(lk.closed).toBe(1);
      expect(service.log).toEqual(["describe Home", "start", "stop"]);
    });

    it("leaves the call from the notification, with the app in the background", async () => {
      await join();
      await appGoes("background");
      log.length = 0;
      await act(async () => service.leave?.());
      expect(call).toBeNull();
      expect(lk.closed).toBe(1);
      expect(service.log.at(-1)).toBe("stop");
      expect(log).toEqual(["home left", "close home"]);
    });

    it("leaves the call when the app is swiped away, which takes down everything drawn", async () => {
      await join();
      await appGoes("background");
      log.length = 0;
      await act(async () => root.unmount());
      expect(lk.closed).toBe(1);
      expect(service.log.at(-1)).toBe("stop");
      expect(service.leave).toBeUndefined();
      expect(log).toEqual(["close home"]);
      root = createRoot(container);
    });
  });
});
