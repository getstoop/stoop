import { create } from "@bufbuild/protobuf";
import { ActivityCardKind, ActivityCardSchema, ActivityTab } from "@stoop/gen/stoop/chat/v1/activity_pb";
import { ReadySchema, type ServerEvent, ServerEventSchema } from "@stoop/gen/stoop/realtime/v1/realtime_pb";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SavedServer } from "../api/servers";
import { showsCurrentList } from "./feed";

// The real provider with its loads, the socket's events and React
// Native's AppState faked, rendered with web's react-dom into a stub
// element as RealtimeProvider's test is. What is asserted is when the
// open tab's list counts as current around a return from the
// background: what Mark all read and the sections' buttons wait for.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Load = { resolve: () => void; reject: (err: Error) => void };

const { app, loads, events } = vi.hoisted(() => ({
  app: { state: "active", listeners: new Set<(state: string) => void>() },
  loads: [] as Load[],
  events: { listener: null as ((event: unknown) => void) | null },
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
vi.mock("../api/activity", () => ({
  loadActivityCards: () =>
    new Promise((resolve, reject) => {
      loads.push({
        resolve: () =>
          resolve({
            cards: [create(ActivityCardSchema, { key: "k", kind: ActivityCardKind.MENTIONS, unread: true })],
            flags: { forYouAlert: true, threadsAlert: false, threadsUnread: false },
          }),
        reject,
      });
    }),
  loadReader: () => Promise.resolve({ id: "me", username: "me" }),
  readActivity: vi.fn(),
}));
vi.mock("../api/messages", () => ({ markRead: vi.fn(), markThreadRead: vi.fn() }));
vi.mock("../api/servers", () => ({ sessionToken: () => Promise.resolve("session") }));
vi.mock("../notifications/dismiss", () => ({ dismissNotifications: () => Promise.resolve() }));
vi.mock("../realtime/RealtimeProvider", () => ({
  useServerEvents: (_id: string, listener: (event: unknown) => void) => {
    events.listener = listener;
  },
}));
vi.stubGlobal("window", {});
const { default: ActivityProvider, useActivity } = await import("./ActivityProvider");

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

const SERVER = { id: "s1", origin: "https://stoop.example" } as SavedServer;
let current = false;
function Probe(): ReactNode {
  const { feed, tab } = useActivity();
  current = showsCurrentList(feed, tab);
  return null;
}

const settle = () => act(async () => {});
const appGoes = (state: string) =>
  act(() => {
    app.state = state;
    for (const listener of [...app.listeners]) listener(state);
  });
const ready = () =>
  act(() => {
    const event: ServerEvent = create(ServerEventSchema, {
      payload: { case: "ready", value: create(ReadySchema, {}) },
    });
    events.listener?.(event);
  });
const land = async (load: Load | undefined) => {
  await act(async () => load?.resolve());
  await settle();
};

describe("the open tab's current list around a return", () => {
  let root: Root;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    app.state = "active";
    loads.length = 0;
    root = createRoot(container);
    await act(async () =>
      root.render(createElement(ActivityProvider, { server: SERVER, children: createElement(Probe) })),
    );
    await settle();
    await land(loads[0]);
    expect(current).toBe(true);
  });
  afterEach(() => {
    act(() => root.unmount());
    vi.useRealTimers();
  });

  it("is not current from the moment the app goes to the background, through its return", async () => {
    await appGoes("background");
    expect(current).toBe(false);
    await appGoes("active");
    expect(current).toBe(false);
  });

  it("stays not current when a load out as the app went lands in the background", async () => {
    await ready();
    await settle();
    const older = loads.at(-1);
    await appGoes("background");
    await land(older);
    expect(current).toBe(false);
  });

  it("is current again once the load that follows lands, from Ready or without it", async () => {
    await appGoes("background");
    await appGoes("active");
    await ready();
    await settle();
    await land(loads.at(-1));
    expect(current).toBe(true);

    await appGoes("background");
    await appGoes("active");
    expect(current).toBe(false);
    // No Ready: the load goes anyway after the grace.
    await act(async () => vi.advanceTimersByTime(3000));
    await settle();
    await land(loads.at(-1));
    expect(current).toBe(true);
  });

  it("stays not current when a load started before the return lands", async () => {
    await ready();
    await settle();
    const older = loads.at(-1);
    await appGoes("background");
    await appGoes("active");
    await land(older);
    expect(current).toBe(false);
  });

  it("stays not current when the load after the return fails", async () => {
    await appGoes("background");
    await appGoes("active");
    await ready();
    await settle();
    await act(async () => loads.at(-1)?.reject(new Error("offline")));
    await settle();
    expect(current).toBe(false);
  });

  it("stays current through a moment between, which misses nothing", async () => {
    await appGoes("inactive");
    await appGoes("active");
    expect(current).toBe(true);
  });
});
