import type { Message } from "@stoop/gen/stoop/chat/v1/message_pb";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The hook over a list that only records being sent to its edge; it
// renders with web's react-dom into a stub element, as useSavedDraft's
// test does. What the hold itself does is edgeHold's test; here it is
// what the screen's state tells it.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// react-dom looks for a window as it loads, and for this much of an
// element to render into.
vi.stubGlobal("window", {});
const { useEdgeHold } = await import("./useEdgeHold");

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

const scrollToOffset = vi.fn();
const list = { current: { scrollToOffset } } as never;
const upTo = (last: number) =>
  Array.from({ length: last }, (_, index) => ({ id: `m${String(index + 1).padStart(3, "0")}` }) as Message);

type Shown = { last: number; mount?: string; hasNewer?: boolean; atEdge?: boolean; landing?: boolean; active?: boolean };
let root: Root;
let result: ReturnType<typeof useEdgeHold>;

function Screen({ last, mount = "one", hasNewer = false, atEdge = true, landing = false, active = true }: Shown) {
  const messages = upTo(last);
  const newestId = messages.at(-1)?.id ?? "";
  result = useEdgeHold({ list, mount, messages, newestId, hasNewer, atEdge, landing, active });
  return null;
}
const show = (shown: Shown) => act(() => root.render(createElement(Screen, shown)));

// Whether the list is put at its edge as its content changes size.
function holds() {
  scrollToOffset.mockClear();
  result.edgeHold.resized();
  return scrollToOffset.mock.calls.length > 0;
}

beforeEach(() => {
  vi.useFakeTimers();
  root = createRoot(container);
  // Open at the newest of ten, and the hold that opening began over.
  show({ last: 10 });
  vi.advanceTimersByTime(5000);
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
});

describe("useEdgeHold", () => {
  it("leaves one arrival to slide in, and holds for the next in quick succession", () => {
    show({ last: 11 });
    expect(holds()).toBe(false);
    vi.advanceTimersByTime(100);
    // The first was tall, and has pushed the list off the edge.
    show({ last: 12, atEdge: false });
    expect(holds()).toBe(true);
    expect(scrollToOffset).toHaveBeenCalledWith({ offset: 0, animated: false });
  });

  it("holds for several arriving at once", () => {
    show({ last: 13 });
    expect(holds()).toBe(true);
  });

  it("does not hold for a reader scrolled up", () => {
    show({ last: 10, atEdge: false });
    show({ last: 13, atEdge: false });
    show({ last: 16, atEdge: false });
    expect(holds()).toBe(false);
  });

  it("lets go for a drag, for a landing, and as the app leaves the front", () => {
    show({ last: 13 });
    result.edgeHold.dragStarted();
    expect(holds()).toBe(false);
    result.edgeHold.dragEnded();

    show({ last: 16 });
    expect(holds()).toBe(true);
    show({ last: 16, landing: true });
    expect(holds()).toBe(false);

    show({ last: 19 });
    expect(holds()).toBe(true);
    show({ last: 19, active: false });
    expect(holds()).toBe(false);
  });

  it("does not carry a hold over to another list", () => {
    show({ last: 13 });
    show({ last: 13, mount: "two" });
    expect(holds()).toBe(false);
  });

  it("neither follows nor holds for a page, the last one included", () => {
    show({ last: 10, hasNewer: true });
    expect(result.following).toBe(false);
    show({ last: 20, hasNewer: true });
    expect(holds()).toBe(false);
    // The page that reaches the newest message: the reader is left at the
    // newest of the rows before it, and a message then is not followed.
    show({ last: 30 });
    expect(holds()).toBe(false);
    expect(result.following).toBe(false);
    show({ last: 31, atEdge: false });
    expect(result.following).toBe(false);
    // They scroll to the newest message, a finger on the list, then
    // several arrive.
    result.edgeHold.dragStarted();
    scrollToOffset.mockClear();
    act(() => result.atLatest());
    expect(result.following).toBe(true);
    expect(scrollToOffset).not.toHaveBeenCalled();
    result.edgeHold.dragEnded();
    show({ last: 34 });
    expect(holds()).toBe(true);
  });

  it("does not follow for being at the edge of a range that stops short", () => {
    show({ last: 10, hasNewer: true });
    act(() => result.atLatest());
    expect(result.following).toBe(false);
  });

  // Its rows are shorter than the list counts as away, so the list tells
  // of being at the newest message while short of it by their height.
  it("takes the list to its edge after a last page of a row or two", () => {
    show({ last: 10, hasNewer: true });
    show({ last: 11 });
    scrollToOffset.mockClear();
    act(() => result.atLatest());
    expect(result.following).toBe(true);
    expect(scrollToOffset).toHaveBeenCalledWith({ offset: 0, animated: true });
    // Once: it is following from then on.
    scrollToOffset.mockClear();
    act(() => result.atLatest());
    expect(scrollToOffset).not.toHaveBeenCalled();
  });

  it("follows in a list that takes the place of one still waiting", () => {
    show({ last: 10, hasNewer: true });
    show({ last: 30 });
    expect(result.following).toBe(false);
    show({ last: 30, mount: "two" });
    expect(result.following).toBe(true);
  });

  it("follows at once after a last page that shows nothing new", () => {
    show({ last: 10, hasNewer: true });
    show({ last: 10 });
    expect(result.following).toBe(true);
  });

  it("follows at once in a list that takes the place of one that stopped short", () => {
    show({ last: 10, hasNewer: true });
    // Back to the newest message: the newest page, in a list of its own.
    show({ last: 60, mount: "two" });
    expect(result.following).toBe(true);
  });
});
