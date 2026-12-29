import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { drawn } from "./video";

// When a picture is asked for and let go, over the real count of who
// draws it (video.ts drawn), with LiveKit's view and React Native faked.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const app = vi.hoisted(() => ({ state: "active", listeners: new Set<(state: string) => void>() }));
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
  StyleSheet: { create: (styles: object) => styles },
  View: () => null,
}));
vi.mock("@livekit/react-native", () => ({ VideoTrack: () => null }));
vi.stubGlobal("window", {});
const { default: CallPicture } = await import("./CallPicture");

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

describe("a picture on screen", () => {
  let root: Root;
  let sent: boolean[];
  const appGoes = (state: string) =>
    act(async () => {
      app.state = state;
      for (const listener of app.listeners) listener(state);
    });

  beforeEach(async () => {
    app.state = "active";
    sent = [];
    const track = { draw: drawn((on) => sent.push(on)) };
    root = createRoot(container);
    await act(async () =>
      root.render(createElement(CallPicture, { picture: { userId: "priya", source: "screen", track } })),
    );
  });
  afterEach(async () => {
    await act(async () => root.unmount());
  });

  it("is let go in the background and asked for again on the way back", async () => {
    expect(sent).toEqual([true]);
    await appGoes("background");
    expect(sent).toEqual([true, false]);
    await appGoes("active");
    expect(sent).toEqual([true, false, true]);
  });

  it("is kept under the app switcher or a system sheet", async () => {
    await appGoes("inactive");
    await appGoes("active");
    expect(sent).toEqual([true]);
  });

  it("is let go once when it goes while in the background", async () => {
    await appGoes("background");
    await act(async () => root.unmount());
    expect(sent).toEqual([true, false]);
    root = createRoot(container);
  });
});
