import { create } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import {
  type Message,
  MessageSchema,
} from "../../../gen/stoop/chat/v1/message_pb";
import {
  anchorMoved,
  arrived,
  EMPTY,
  edgesReached,
  emptyLanding,
  newestChange,
} from "./edges";

const message = (id: string): Message =>
  create(MessageSchema, { id, channelId: "c1" });

describe("edgesReached", () => {
  it("reaches neither edge in the middle of a long window", () => {
    expect(edgesReached({ startIndex: 40, endIndex: 60 }, 120, 4)).toEqual({
      older: false,
      newer: false,
    });
  });

  it("reaches the older edge within the lead of the first row", () => {
    expect(edgesReached({ startIndex: 4, endIndex: 20 }, 120, 4).older).toBe(
      true,
    );
    expect(edgesReached({ startIndex: 5, endIndex: 20 }, 120, 4).older).toBe(
      false,
    );
  });

  it("reaches the newer edge within the lead of the last row", () => {
    expect(edgesReached({ startIndex: 100, endIndex: 115 }, 120, 4).newer).toBe(
      true,
    );
    expect(edgesReached({ startIndex: 100, endIndex: 114 }, 120, 4).newer).toBe(
      false,
    );
  });

  it("a short window has both edges on screen", () => {
    expect(edgesReached({ startIndex: 0, endIndex: 5 }, 6, 4)).toEqual({
      older: true,
      newer: true,
    });
  });

  it("no range or no rows reaches nothing", () => {
    expect(edgesReached(null, 10, 4)).toEqual({ older: false, newer: false });
    expect(edgesReached({ startIndex: 0, endIndex: 0 }, 0, 4)).toEqual({
      older: false,
      newer: false,
    });
  });
});

describe("anchorMoved", () => {
  const a = message("a");
  const b = message("b");
  const c = message("c");
  const older = { edge: "older" as const, id: "b", top: 100 };
  const newer = { edge: "newer" as const, id: "b", top: 100 };

  it("stays pending while the anchored edge is as it was", () => {
    expect(anchorMoved(older, [b, c])).toBe(false);
    expect(anchorMoved(newer, [a, b])).toBe(false);
  });

  it("an older page moves the oldest; an arrival at the end does not", () => {
    expect(anchorMoved(older, [a, b, c])).toBe(true);
    expect(anchorMoved(older, [b, c, a])).toBe(false);
  });

  it("a newer page moves the newest; a prepend does not", () => {
    expect(anchorMoved(newer, [a, b, c])).toBe(true);
    expect(anchorMoved(newer, [c, a, b])).toBe(false);
  });

  it("a window without the anchored message counts as moved", () => {
    expect(anchorMoved(older, [a, c])).toBe(true);
    expect(anchorMoved(newer, [])).toBe(true);
  });
});

describe("newestChange", () => {
  const a = message("a");
  const b = message("b");
  const c = message("c");

  it("is first until a window was seen", () => {
    expect(newestChange(undefined, [])).toBe("first");
    expect(newestChange(undefined, [a, b])).toBe("first");
  });

  it("is an arrival when messages extend the end", () => {
    expect(newestChange("b", [a, b, c])).toBe("arrival");
    // A catch-up after a reconnect brings several at once.
    expect(newestChange("a", [a, b, c])).toBe("arrival");
    expect(arrived("a", [a, b, c]).map((row) => row.id)).toEqual(["b", "c"]);
  });

  it("is the same when the newest stays, whatever happened above it", () => {
    expect(newestChange("b", [a, b])).toBe("same");
    expect(newestChange("b", [c, a, b])).toBe("same");
  });

  it("is replaced when the window was swapped or pruned past the newest", () => {
    expect(newestChange("a", [b, c])).toBe("replaced");
    expect(newestChange("a", [])).toBe("replaced");
    expect(arrived("a", [b, c])).toEqual([]);
  });

  // A view that landed holding nothing (an empty channel or thread, or
  // its last message deleted after landing): its first message is an
  // arrival, followed to the end and read, never an opening that lands
  // on its New line.
  it("after landing empty, the first message is an arrival", () => {
    expect(newestChange(EMPTY, [a])).toBe("arrival");
    expect(newestChange(EMPTY, [a, b])).toBe("arrival");
    expect(arrived(EMPTY, [a, b]).map((row) => row.id)).toEqual(["a", "b"]);
    // Before the first page landed it is the opening.
    expect(newestChange(undefined, [a])).toBe("first");
  });
});

describe("emptyLanding", () => {
  it("lands an opened view that holds nothing", () => {
    expect(emptyLanding(true, true, 0)).toBe(true);
  });

  // A space channel with history whose rows are held back while the
  // block list loads: not empty, so not landed; its rows land when they
  // come, maybe on their New line.
  it("waits for the block list", () => {
    expect(emptyLanding(true, false, 0)).toBe(false);
  });

  it("waits for the first page, and leaves a view with rows alone", () => {
    expect(emptyLanding(false, true, 0)).toBe(false);
    expect(emptyLanding(true, true, 3)).toBe(false);
  });
});
