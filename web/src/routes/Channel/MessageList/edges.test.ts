import { create } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import {
  type Message,
  MessageSchema,
} from "../../../gen/stoop/chat/v1/message_pb";
import {
  anchorMoved,
  arrivedSince,
  edgesReached,
  landsOnNewLine,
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

describe("arrivedSince", () => {
  const rows = ["a", "b", "c", "d"].map(message);
  const seen = { newestId: "b", live: true, generation: 1 };
  const ids = (messages: Message[]) => messages.map((row) => row.id);

  it("is the one message an event added, or a reconnect's batch", () => {
    expect(ids(arrivedSince(seen, 1, rows.slice(0, 3)))).toEqual(["c"]);
    expect(ids(arrivedSince(seen, 1, rows))).toEqual(["c", "d"]);
  });

  it("is a batch still when the newest seen was deleted meanwhile", () => {
    expect(ids(arrivedSince(seen, 1, [rows[0], rows[2]]))).toEqual(["c"]);
  });

  it("is nothing when the newest stays or goes", () => {
    expect(arrivedSince(seen, 1, rows.slice(0, 2))).toEqual([]);
    expect(arrivedSince(seen, 1, rows.slice(0, 1))).toEqual([]);
  });

  it("is nothing for a page loaded forward, the last one included", () => {
    expect(arrivedSince({ ...seen, live: false }, 1, rows)).toEqual([]);
  });

  it("is nothing for a window a jump replaced", () => {
    expect(arrivedSince(seen, 2, rows)).toEqual([]);
  });
});

describe("landsOnNewLine", () => {
  it("lands once per opening, wherever the window ends", () => {
    expect(landsOnNewLine({ live: true, landedBefore: false })).toBe(true);
    expect(landsOnNewLine({ live: false, landedBefore: false })).toBe(true);
  });

  it("goes to the bottom of a live window when mounted again", () => {
    expect(landsOnNewLine({ live: true, landedBefore: true })).toBe(false);
  });

  it("lands again when mounted on a window short of the newest", () => {
    expect(landsOnNewLine({ live: false, landedBefore: true })).toBe(true);
  });
});
