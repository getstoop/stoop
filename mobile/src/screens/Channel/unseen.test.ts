import { create } from "@bufbuild/protobuf";
import type { BlockedIds } from "@stoop/core/blocks";
import { type ChannelLog, emptyLog, FROM_EVENT, FROM_PAGE, opened, paged, withArrivals } from "@stoop/core/channelLog";
import { ListMessagesResponseSchema } from "@stoop/gen/stoop/chat/v1/chat_pb";
import { type Message, MessageSchema } from "@stoop/gen/stoop/chat/v1/message_pb";
import { describe, expect, it } from "vitest";
import { lastThere, newCount, nextSeen, type Seen } from "./unseen";

const ME = "me";
const NOBODY: BlockedIds = new Set();

const message = (id: string, more: { by?: string; quiet?: boolean; deleted?: boolean; threadRootId?: string } = {}) => {
  const { by = "ada", ...rest } = more;
  return create(MessageSchema, { id, channelId: "c", seq: BigInt(id), content: "hi", author: { id: by }, ...rest });
};
const page = (ids: string[], hasNewer = false) =>
  create(ListMessagesResponseSchema, { messages: ids.map((id) => message(id)), hasNewer });

// The screen over a log: what is seen after each thing that happens, and
// what the jump control counts. `marker` is the reader's, as the header
// holds it ("" in a channel never opened), and `last` the channel's last
// message as the screen opened.
function screen(ids: string[], { hasNewer = false, marker = "", last = ids.at(-1) ?? "" } = {}) {
  let log: ChannelLog = opened(emptyLog("c"), { generation: 0, res: page(ids, hasNewer) });
  let seen: Seen = { mount: "", live: false, to: "" };
  let atEdge = !hasNewer;
  let readTo = marker;
  const show = () => {
    seen = nextSeen(seen, {
      mount: `c/${log.channel.generation}`,
      live: !log.channel.hasNewer,
      newestId: log.channel.newestId ?? "",
      atEdge,
    });
  };
  show();
  return {
    seenTo: () => seen.to,
    count: (blocked = NOBODY) => newCount(log.rows, seen.to, readTo, last, ME, blocked),
    scroll(toEdge: boolean) {
      atEdge = toEdge;
      show();
    },
    arrive(...rows: Message[]) {
      for (const row of rows) {
        log = withArrivals(log, [row], FROM_EVENT);
        show();
      }
    },
    // A reconnect's catch-up: every row missed, in one go.
    caughtUp(...rows: Message[]) {
      log = withArrivals(log, rows, FROM_PAGE);
      show();
    },
    pageNewer(res: ReturnType<typeof page>) {
      log = paged(log, "newer", { generation: log.channel.generation, res });
      show();
    },
    newestPage(ids: string[]) {
      log = opened(log, { generation: log.channel.generation, res: page(ids) });
      show();
    },
    marked(id: string) {
      readTo = id;
    },
  };
}

describe("a range that reaches the newest message", () => {
  it("sees an arrival at once with the reader at the latest", () => {
    const channel = screen(["10", "11"]);
    channel.arrive(message("12"));
    expect(channel.seenTo()).toBe("12");
    expect(channel.count()).toBe(0);
  });

  it("counts arrivals while scrolled away, and none once back at the latest", () => {
    const channel = screen(["10", "11"]);
    channel.scroll(false);
    channel.arrive(message("12"), message("13"), message("14"));
    expect(channel.seenTo()).toBe("11");
    expect(channel.count()).toBe(3);
    channel.scroll(true);
    expect(channel.seenTo()).toBe("14");
    expect(channel.count()).toBe(0);
  });

  it("sees a caught-up batch at the latest, and counts one while scrolled away", () => {
    const missed = Array.from({ length: 30 }, (_, index) => message(String(20 + index)));
    const channel = screen(["10", "11"]);
    channel.caughtUp(...missed.slice(0, 10));
    expect(channel.seenTo()).toBe("29");
    expect(channel.count()).toBe(0);
    channel.scroll(false);
    channel.caughtUp(...missed.slice(10));
    expect(channel.seenTo()).toBe("29");
    expect(channel.count()).toBe(20);
  });

  it("does not count what is quiet, the reader's own, a blocked person's, deleted or only in a thread", () => {
    const channel = screen(["10"]);
    channel.scroll(false);
    channel.arrive(
      message("11", { quiet: true }),
      message("12", { by: ME }),
      message("13", { by: "blocked" }),
      message("14", { deleted: true }),
      message("15", { threadRootId: "10" }),
      message("16"),
    );
    expect(channel.count(new Set(["blocked"]))).toBe(1);
  });

  it("does not count what was read on another device", () => {
    const channel = screen(["10"]);
    channel.scroll(false);
    channel.arrive(message("11"), message("12"));
    channel.marked("11");
    expect(channel.count()).toBe(1);
  });
});

describe("a range that stops short of the newest message", () => {
  it("counts what arrives beyond it, until the newest page is back", () => {
    const channel = screen(["10", "11"], { hasNewer: true, marker: "30" });
    channel.arrive(message("31"), message("32", { by: ME }), message("33"));
    expect(channel.seenTo()).toBe("11");
    expect(channel.count()).toBe(2);
    channel.newestPage(["31", "32", "33"]);
    expect(channel.seenTo()).toBe("33");
    expect(channel.count()).toBe(0);
  });

  it("sees what each page brings, the last one's too, wherever the reader is", () => {
    const channel = screen(["10", "11"], { hasNewer: true, marker: "13" });
    channel.arrive(message("14"));
    channel.pageNewer(page(["12", "13"], true));
    expect(channel.seenTo()).toBe("13");
    expect(channel.count()).toBe(1);
    channel.pageNewer(page(["14"]));
    expect(channel.seenTo()).toBe("14");
    expect(channel.count()).toBe(0);
    channel.arrive(message("15"));
    expect(channel.seenTo()).toBe("14");
    expect(channel.count()).toBe(1);
  });

  // A reconnect asks for the newest page again and merges it: rows beyond
  // the range that are not new.
  it("does not count held rows the marker is past", () => {
    const channel = screen(["10", "11"], { hasNewer: true, marker: "30" });
    channel.arrive(message("29"), message("30"), message("31"));
    expect(channel.count()).toBe(1);
  });

  it("counts only what came since the screen opened in a channel never opened", () => {
    const channel = screen(["10", "11"], { hasNewer: true, last: "30" });
    expect(channel.count()).toBe(0);
    // A reconnect's newest page: its history, and one that arrived.
    channel.caughtUp(message("29"), message("30"), message("31"));
    expect(channel.count()).toBe(1);
    channel.arrive(message("32"));
    expect(channel.count()).toBe(2);
    channel.newestPage(["31", "32"]);
    expect(channel.count()).toBe(0);
  });

  // A thread opened first loads the channel's newest page, and the
  // channel then opens at an older message with those rows still held.
  it("does not count unread rows that were there as the screen opened", () => {
    const channel = screen(["10", "11"], { hasNewer: true, marker: "09", last: "30" });
    channel.caughtUp(message("28"), message("29"), message("30"));
    expect(channel.count()).toBe(0);
    channel.arrive(message("31"));
    expect(channel.count()).toBe(1);
  });

  it("goes by the marker once a channel never opened gets one", () => {
    const channel = screen(["10", "11"], { hasNewer: true, last: "30" });
    channel.arrive(message("31"), message("32"));
    channel.marked("31");
    expect(channel.count()).toBe(1);
  });

  it("counts every arrival in a channel that was empty", () => {
    const channel = screen([]);
    channel.scroll(false);
    channel.arrive(message("1"), message("2"));
    expect(channel.count()).toBe(2);
  });
});

describe("a thread's replies", () => {
  const inThread = (row: Message) => row.threadRootId === "10";
  const reply = (id: string, more: Parameters<typeof message>[1] = {}) => message(id, { threadRootId: "10", ...more });
  const held = (...rows: Message[]): ChannelLog["rows"] => new Map(rows.map((row) => [row.id, row]));
  const count = (rows: ChannelLog["rows"], seenTo: string, lastAtOpening: string, marker = "") =>
    newCount(rows, seenTo, marker, lastAtOpening, ME, new Set(["blocked"]), inThread);

  it("counts them by the channel's rules, and nothing outside the thread", () => {
    const rows = held(
      message("10"),
      reply("11"),
      reply("12"),
      reply("13", { by: ME }),
      reply("14", { quiet: true }),
      reply("15", { by: "blocked" }),
      reply("16", { deleted: true }),
      message("17"),
      reply("18", { threadRootId: "9" }),
      reply("19"),
    );
    expect(count(rows, "11", "11")).toBe(2);
    expect(count(rows, "19", "11")).toBe(0);
  });

  it("does not count what the thread's marker is past", () => {
    const rows = held(reply("11"), reply("12"), reply("13"));
    expect(count(rows, "11", "11", "11")).toBe(2);
    expect(count(rows, "11", "11", "12")).toBe(1);
  });

  it("does not count what was there as one never read opened, beyond a range that stops short", () => {
    expect(count(held(reply("11"), reply("29"), reply("30"), reply("31")), "11", "30")).toBe(1);
  });
});

describe("lastThere", () => {
  it("is the header's last message over a page of older rows", () => {
    const log = opened(emptyLog("c"), { generation: 0, res: page(["10", "11"], true) });
    expect(lastThere("30", log.rows)).toBe("30");
  });

  // A thread was open first: the header is as old as its load, and the
  // log took what arrived in the channel since.
  it("is a row the log holds past the header's last message", () => {
    const log = withArrivals(opened(emptyLog("c"), { generation: 0, res: page(["29", "30"]) }), [message("31")], FROM_EVENT);
    expect(lastThere("30", log.rows)).toBe("31");
  });

  it("is nothing in an empty channel", () => {
    expect(lastThere("", emptyLog("c").rows)).toBe("");
  });
});

describe("nextSeen", () => {
  it("is the same object while nothing changed", () => {
    const seen: Seen = { mount: "c/1", live: true, to: "5" };
    expect(nextSeen(seen, { mount: "c/1", live: true, newestId: "5", atEdge: true })).toBe(seen);
    expect(nextSeen(seen, { mount: "c/1", live: true, newestId: "6", atEdge: false })).toBe(seen);
  });

  it("starts afresh with another range", () => {
    const seen: Seen = { mount: "c/1", live: true, to: "5" };
    expect(nextSeen(seen, { mount: "c/2", live: true, newestId: "9", atEdge: false }).to).toBe("9");
  });
});
