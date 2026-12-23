import { create } from "@bufbuild/protobuf";
import { MessageSchema, SystemEventSchema, TopicChangedSchema } from "@stoop/gen/stoop/chat/v1/message_pb";
import { describe, expect, it, vi } from "vitest";
import { markDue, newestToRead, readShown, type Shown } from "./readPass";

const message = (id: string) => create(MessageSchema, { id, content: "hi" });
// A topic set: quiet, as every system message is so far.
const systemRow = (id: string) =>
  create(MessageSchema, {
    id,
    quiet: true,
    event: create(SystemEventSchema, {
      kind: { case: "topicChanged", value: create(TopicChangedSchema, { topic: "Friday nights" }) },
    }),
  });

describe("newestToRead", () => {
  it("is the newest row when it is a message", () => {
    expect(newestToRead([message("4"), systemRow("5"), message("6")], "", "6")).toBe("6");
  });

  it("passes over quiet rows to the newest message", () => {
    expect(newestToRead([message("4"), systemRow("5"), systemRow("6")], "", "6")).toBe("4");
  });

  it("is the channel's last message when the page shown holds only quiet rows", () => {
    expect(newestToRead([systemRow("5"), systemRow("6")], "4", "6")).toBe("4");
  });

  it("is the newest shown message when the channel's last message is older", () => {
    expect(newestToRead([message("4"), message("6"), systemRow("7")], "5", "7")).toBe("6");
  });

  // A range that stops short of the channel's last message, or a header
  // that answered before the rows: that message is not in the range.
  it("never passes the newest row in the range", () => {
    expect(newestToRead([message("4"), systemRow("5")], "8", "5")).toBe("4");
    expect(newestToRead([systemRow("5"), systemRow("6")], "8", "6")).toBe("");
  });

  // What arrived while the reader was away from the latest (unseen.ts).
  it("leaves out what is not seen yet, the channel's last message too", () => {
    const messages = [message("4"), message("5"), message("6")];
    expect(newestToRead(messages, "", "4")).toBe("4");
    expect(newestToRead(messages, "6", "4")).toBe("4");
    expect(newestToRead(messages, "6", "6")).toBe("6");
  });

  it("is nothing with no rows, whatever the channel's last message", () => {
    expect(newestToRead([], "4", "")).toBe("");
  });

  it("is nothing with no message to read", () => {
    expect(newestToRead([systemRow("5")], "", "5")).toBe("");
    expect(newestToRead([], "", "")).toBe("");
  });
});

describe("markDue", () => {
  it("is due for a row past the marker that this screen has not marked", () => {
    expect(markDue("5", "4", "", true)).toBe(true);
    expect(markDue("6", "4", "5", true)).toBe(true);
    expect(markDue("5", "4", "", false)).toBe(true);
  });

  it("is not due with the marker there, or once marked", () => {
    expect(markDue("5", "5", "", true)).toBe(false);
    expect(markDue("5", "4", "5", true)).toBe(false);
  });

  it("is due with no marker only once the range reaches the newest message", () => {
    expect(markDue("5", "", "", false)).toBe(false);
    expect(markDue("5", "", "", true)).toBe(true);
    expect(markDue("5", "", "5", true)).toBe(false);
  });
});

// A screen's passes in order, over the same memory and a fake move. The
// marker in `readTo` stays put, as a header does between events.
function reader() {
  const memory = { marked: { current: "" } };
  const moveMarker = vi.fn<() => Promise<unknown>>(async () => {});
  const pass = (shown: Partial<Shown>) =>
    readShown(memory, { loaded: true, newestId: "5", readTo: "5", live: true, onScreen: true, ...shown }, moveMarker);
  return { memory, moveMarker, pass };
}

describe("readShown", () => {
  it("moves the marker again when an older answer puts it back, not while a move is out", async () => {
    const { pass, moveMarker } = reader();
    await pass({ newestId: "6", readTo: "5" });
    await pass({ newestId: "6", readTo: "5" });
    expect(moveMarker).toHaveBeenCalledTimes(1);
    await pass({ newestId: "6", readTo: "6" });
    await pass({ newestId: "6", readTo: "5" });
    expect(moveMarker).toHaveBeenCalledTimes(2);
  });

  it("moves the marker for each live row", async () => {
    const { pass, moveMarker } = reader();
    await pass({ newestId: "6" });
    await pass({ newestId: "7" });
    expect(moveMarker).toHaveBeenCalledTimes(2);
  });

  it("does nothing on a rerun with nothing new", async () => {
    const { pass, moveMarker } = reader();
    await pass({});
    expect(moveMarker).not.toHaveBeenCalled();
  });

  it("moves the marker once for a row, however many passes see it", async () => {
    const { pass, moveMarker } = reader();
    await pass({ newestId: "6" });
    await pass({ newestId: "6" });
    expect(moveMarker).toHaveBeenCalledTimes(1);
  });

  it("asks for nothing until it is loaded, or off screen", async () => {
    const { pass, moveMarker } = reader();
    await pass({ loaded: false, readTo: "", newestId: "6" });
    await pass({ onScreen: false, newestId: "6" });
    expect(moveMarker).not.toHaveBeenCalled();
  });

  it("marks nothing while the range ends before the marker, then once a page passes it", async () => {
    const { pass, moveMarker } = reader();
    await pass({ newestId: "3", live: false });
    await pass({ newestId: "5", live: false });
    expect(moveMarker).not.toHaveBeenCalled();
    await pass({ newestId: "6", live: false });
    expect(moveMarker).toHaveBeenCalledTimes(1);
  });

  it("marks a channel never opened once a page reaches its newest message, not before", async () => {
    const { pass, moveMarker } = reader();
    await pass({ readTo: "", newestId: "3", live: false });
    await pass({ readTo: "", newestId: "6", live: false });
    expect(moveMarker).not.toHaveBeenCalled();
    // The last page can bring nothing to compare, only that it was the last.
    await pass({ readTo: "", newestId: "6", live: true });
    expect(moveMarker).toHaveBeenCalledTimes(1);
  });

  it("marks a channel never opened at once when it opens at its newest message", async () => {
    const { pass, moveMarker } = reader();
    await pass({ readTo: "", newestId: "6" });
    expect(moveMarker).toHaveBeenCalledTimes(1);
  });

  // Read on another device while an old page is shown here.
  it("goes by the marker once a channel never opened gets one", async () => {
    const { pass, moveMarker } = reader();
    await pass({ readTo: "", newestId: "3", live: false });
    await pass({ readTo: "5", newestId: "3", live: false });
    expect(moveMarker).not.toHaveBeenCalled();
    await pass({ readTo: "5", newestId: "6", live: false });
    expect(moveMarker).toHaveBeenCalledTimes(1);
  });

  // The whole channel was read, to "9": the pages between are read, and
  // so is a range back before it.
  it("marks nothing more until a page passes where the marker went", async () => {
    const { pass, moveMarker } = reader();
    await pass({ newestId: "6" });
    await pass({ newestId: "8", readTo: "9" });
    await pass({ newestId: "4", readTo: "9" });
    expect(moveMarker).toHaveBeenCalledTimes(1);
    await pass({ newestId: "91", readTo: "9" });
    expect(moveMarker).toHaveBeenCalledTimes(2);
  });

  it("can move the marker again after a failure", async () => {
    const { pass, moveMarker, memory } = reader();
    moveMarker.mockRejectedValueOnce(new Error("refused"));
    await pass({ newestId: "6" });
    expect(memory.marked.current).toBe("");
    await pass({ newestId: "6" });
    expect(moveMarker).toHaveBeenCalledTimes(2);
  });

  it("keeps two passes in flight apart: a late failure leaves the newer marker", async () => {
    const { pass, moveMarker, memory } = reader();
    moveMarker.mockRejectedValueOnce(new Error("refused")).mockResolvedValueOnce(undefined);
    const first = pass({ newestId: "6" });
    const second = pass({ newestId: "7" });
    await second;
    await first;
    expect(moveMarker).toHaveBeenCalledTimes(2);
    expect(memory.marked.current).toBe("7");
  });
});
