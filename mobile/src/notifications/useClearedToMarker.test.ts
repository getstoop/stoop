import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dismissNotifications } from "./dismiss";

// When the hook clears, which is React's to answer: it renders with web's
// react-dom into a stub element, as useSavedDraft's test does. What a read
// clears is clear.ts's.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("./dismiss", () => ({ dismissNotifications: vi.fn(async () => {}) }));
// react-dom looks for a window as it loads.
vi.stubGlobal("window", {});
const { useClearedToMarker } = await import("./useClearedToMarker");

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

type Args = Parameters<typeof useClearedToMarker>;
const Screen = ({ args }: { args: Args }) => {
  useClearedToMarker(...args);
  return null;
};
let root: Root;
const render = (...args: Args) => act(async () => root.render(createElement(Screen, { args })));
const cleared = () => vi.mocked(dismissNotifications).mock.calls.map(([read]) => read);

describe("useClearedToMarker", () => {
  beforeEach(() => {
    vi.mocked(dismissNotifications).mockClear();
    root = createRoot(container);
  });
  afterEach(() => act(async () => root.unmount()));

  it("clears a thread up to its marker, as it comes on screen and as the marker moves", async () => {
    const thread = () => ({ serverId: "a", threadRootId: "root" });
    await render(thread(), "m1", false);
    expect(cleared()).toEqual([]);
    await render(thread(), "m1", true);
    await render(thread(), "m1", true);
    await render(thread(), "m2", true);
    expect(cleared()).toEqual([
      { ...thread(), upTo: "m1" },
      { ...thread(), upTo: "m2" },
    ]);
  });

  it("clears nothing of a thread never read, and a channel up to its own marker", async () => {
    await render({ serverId: "a", threadRootId: "root" }, "", true);
    expect(cleared()).toEqual([]);
    await render({ serverId: "a", channelId: "general" }, "m1", true);
    expect(cleared()).toEqual([{ serverId: "a", channelId: "general", upTo: "m1" }]);
  });
});
