import type { ChannelHeader } from "@stoop/core/channelHeader";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// When the hook makes a pass, which is React's to answer: it renders with
// web's react-dom into a stub element, as useSavedDraft's test does. What
// a pass decides is readPass's and reading.test.ts's.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// react-dom looks for a window as it loads.
vi.stubGlobal("window", {});
const { useThreadRead } = await import("./useThreadRead");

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

const readThread = vi.fn<(rootId: string, replyId: string) => Promise<void>>();
const engine = { readThread };
// The header as each load of it lands: the same facts, a new object.
const loadedHeader = () => ({ myUserId: "me" }) as ChannelHeader;

type Shown = Omit<Parameters<typeof useThreadRead>[0], "engine" | "rootId">;
let shown: Shown;
let root: Root;
const Screen = () => {
  useThreadRead({ engine, rootId: "root", ...shown });
  return null;
};
const render = (more: Partial<Shown> = {}) =>
  act(async () => {
    shown = { ...shown, ...more };
    root.render(createElement(Screen));
  });

describe("useThreadRead", () => {
  beforeEach(() => {
    readThread.mockReset().mockResolvedValue();
    shown = { header: loadedHeader(), loaded: true, newestId: "6", readTo: "5", hasNewer: false, onScreen: true };
    root = createRoot(container);
  });
  afterEach(() => act(async () => root.unmount()));

  it("asks again for a read that failed once the socket is back, with nothing new in the thread", async () => {
    readThread.mockRejectedValueOnce(new Error("offline"));
    await render();
    await render();
    expect(readThread).toHaveBeenCalledTimes(1);
    await render({ header: loadedHeader() });
    expect(readThread.mock.calls).toEqual([
      ["root", "6"],
      ["root", "6"],
    ]);
  });

  it("asks once for a read still out, or made, when the header is loaded again", async () => {
    let land = ignore;
    readThread.mockReturnValueOnce(new Promise((resolve) => (land = resolve)));
    await render();
    await render({ header: loadedHeader() });
    await act(async () => land());
    await render({ readTo: "6" });
    await render({ header: loadedHeader() });
    expect(readThread).toHaveBeenCalledTimes(1);
  });

  it("asks for the newest reply there is from a range that stops short of it", async () => {
    await render({ hasNewer: true });
    expect(readThread.mock.calls).toEqual([["root", ""]]);
  });
});
