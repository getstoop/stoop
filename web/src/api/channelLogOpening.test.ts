import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { describe, expect, it, vi } from "vitest";
import { firstNewMessageId } from "../core/grouping";
import { ListMessagesResponseSchema } from "../gen/stoop/chat/v1/chat_pb";
import {
  MessageAuthorSchema,
  MessageSchema,
} from "../gen/stoop/chat/v1/message_pb";
import { openingPage, type Paging, type Reader } from "./channelLogOpening";

const TOTAL = 400;
const id = (index: number) => `m${String(index).padStart(4, "0")}`;

// A channel of TOTAL messages, paged as the server pages it. `quiet` rows
// mark nothing unread, `mine` are the reader's own, `gone` were deleted.
function channel({
  quiet = () => false,
  mine = () => false,
  gone = [],
  inThread = [],
}: {
  quiet?: (index: number) => boolean;
  mine?: (index: number) => boolean;
  gone?: number[];
  inThread?: number[];
} = {}) {
  const rows = Array.from({ length: TOTAL }, (_, index) =>
    create(MessageSchema, {
      id: id(index),
      quiet: quiet(index),
      author: create(MessageAuthorSchema, {
        id: mine(index) ? "me" : "them",
      }),
    }),
  ).filter((_, index) => !gone.includes(index) && !inThread.includes(index));
  const page = (start: number, end: number, threadRootId = "") =>
    create(ListMessagesResponseSchema, {
      messages: rows.slice(Math.max(0, start), end),
      hasOlder: start > 0,
      hasNewer: end < rows.length,
      threadRootId,
    });
  const list = vi.fn(async ({ aroundId, afterId }: Paging) => {
    if (aroundId) {
      if (inThread.some((index) => id(index) === aroundId))
        return page(0, 50, id(0));
      const at = rows.findIndex((row) => row.id === aroundId);
      if (at < 0) throw new ConnectError("message not found", Code.NotFound);
      return page(at - 25, at + 25);
    }
    const from = rows.findIndex((row) => row.id > (afterId ?? ""));
    return page(from, from + 50);
  });
  return { list, newest: page(rows.length - 50, rows.length) };
}

const reader = (marker: number): Reader => ({
  markerId: id(marker),
  myUserId: "me",
});

describe("openingPage", () => {
  it("is the newest page while that reaches the marker", async () => {
    const { list, newest } = channel();
    expect(await openingPage(list, newest, reader(350))).toBe(newest);
    expect(list).not.toHaveBeenCalled();
  });

  it("is the newest page for a channel never opened", async () => {
    const { list, newest } = channel();
    const never = { ...reader(0), markerId: "" };
    expect(await openingPage(list, newest, never)).toBe(newest);
    expect(list).not.toHaveBeenCalled();
  });

  it("is the page around a marker further back", async () => {
    const { list, newest } = channel();
    const page = await openingPage(list, newest, reader(100));
    expect(page.messages[0].id).toBe(id(75));
    expect(list.mock.calls).toEqual([[{ aroundId: id(100) }]]);
  });

  it("is the first page of a thread never read", async () => {
    const { list, newest } = channel();
    // A root's id sorts before its replies'.
    const never = { markerId: "a-root", myUserId: "me" };
    const page = await openingPage(list, newest, never, "a-root");
    expect(list.mock.calls).toEqual([[{ afterId: "a-root" }]]);
    expect(page.messages[0].id).toBe(id(0));
  });

  // The reader's own first reply moves their marker before the root has a
  // summary to hold it, so the thread looks never read.
  it("is that page too when the first reply is the reader's own", async () => {
    const { list, newest } = channel({ mine: (index) => index === 0 });
    const never = { markerId: "a-root", myUserId: "me" };
    const page = await openingPage(list, newest, never, "a-root");
    expect(firstNewMessageId(page.messages, "a-root", "me")).toBe(id(1));
  });

  it("has nothing older on that page, whatever the server says", async () => {
    const { list, newest } = channel();
    const paged = async (paging: Paging) => ({
      ...(await list(paging)),
      hasOlder: true,
    });
    const never = { markerId: "a-root", myUserId: "me" };
    const page = await openingPage(paged, newest, never, "a-root");
    expect(page.hasOlder).toBe(false);
  });

  it("starts after a marker whose message is gone", async () => {
    const { list, newest } = channel({ gone: [100] });
    const page = await openingPage(list, newest, reader(100));
    expect(page.messages[0].id).toBe(id(101));
  });

  it("starts after a marker shown only in a thread", async () => {
    const { list, newest } = channel({ inThread: [100] });
    const page = await openingPage(list, newest, reader(100));
    expect(page.messages[0].id).toBe(id(101));
  });

  it("is the page around the marker when only some of it is not new", async () => {
    const { list, newest } = channel({
      quiet: (index) => index > 100 && index <= 110,
      mine: (index) => index > 110 && index <= 120,
    });
    const page = await openingPage(list, newest, reader(100));
    expect(page.messages[0].id).toBe(id(75));
  });

  it("is the newest page, after one try, when the marker's has nothing new", async () => {
    const { list, newest } = channel({
      quiet: (index) => index > 100 && index <= 160,
      mine: (index) => index > 160 && index <= 190,
    });
    expect(await openingPage(list, newest, reader(100))).toBe(newest);
    expect(list).toHaveBeenCalledTimes(1);
  });

  it("fails, to be tried again, when the page around the marker does", async () => {
    const { newest } = channel();
    const list = () => Promise.reject(new ConnectError("", Code.Unavailable));
    await expect(openingPage(list, newest, reader(100))).rejects.toThrow();
  });
});
