import { create } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import { ChannelSchema } from "../gen/stoop/chat/v1/channel_pb";
import {
  DirectMessageSchema,
  type ListMessagesResponse,
} from "../gen/stoop/chat/v1/chat_pb";
import {
  type Message,
  ThreadSummarySchema,
} from "../gen/stoop/chat/v1/message_pb";
import { ReactionSchema } from "../gen/stoop/chat/v1/reaction_pb";
import { SpaceSchema } from "../gen/stoop/chat/v1/space_pb";
import { type ChannelHeader, NO_ROOMS } from "./channelHeader";
import { channelItems, LOG_CAP, threadItems } from "./channelLog";
import {
  CHANNEL,
  changes,
  event,
  id,
  ids,
  message,
  page,
  rows,
} from "./channelLog/testing";
import {
  type ChannelScreen,
  deleteLeavesUnsure,
  emptyScreen,
  type Landing,
  readLeavesUnsure,
  type ScreenAction,
  screenReducer,
} from "./channelScreen";
import { groupedRows } from "./grouping";
import { NO_CHANNELS } from "./mentions";

const header = (init: Partial<ChannelHeader> = {}): ChannelHeader => ({
  space: create(SpaceSchema, { id: "s1", name: "The Porch" }),
  channel: create(ChannelSchema, {
    id: CHANNEL,
    name: "general",
    lastReadMessageId: id(3),
  }),
  memberCount: 3,
  members: [],
  groups: [],
  myUserId: "me",
  channels: NO_CHANNELS,
  rooms: NO_ROOMS,
  ...init,
});

const run = (actions: ScreenAction[], from = emptyScreen(CHANNEL)) =>
  actions.reduce(screenReducer, from);

const opened = (
  generation: number,
  init: {
    rows?: ReturnType<typeof rows>;
    header?: ChannelHeader;
    landOn?: Landing;
    hasOlder?: boolean;
  } = {},
): ScreenAction => ({
  type: "opened",
  generation,
  header: init.header ?? header(),
  res: page(init.rows ?? rows(0, 10), {
    hasOlder: init.hasOlder ?? true,
    channelSeq: 10,
  }),
  token: "t1",
  landOn: init.landOn,
});

const shown = (state: ChannelScreen) => ids(channelItems(state.log));

describe("opening", () => {
  it("sets the header, the page, the token and the New line's marker", () => {
    const state = run([opened(0)]);
    expect(state.header?.channel.name).toBe("general");
    expect(shown(state)).toEqual(ids(rows(0, 10)));
    expect(state.token).toBe("t1");
    expect(state.newAfter).toBe(id(3));
    expect(state.outcome).toBeNull();
    expect(state.log.seq).toBe(10);
  });

  it("drops a stale open's answer, header and all", () => {
    // Open A is slow; the socket drops; id(9) is deleted unseen; Ready
    // opens again as B, which answers first without it. A's page still
    // has it, at its old seq.
    const fresh = run([
      opened(0, {
        rows: rows(0, 9),
        header: header({
          channel: create(ChannelSchema, { id: CHANNEL, name: "lobby" }),
        }),
      }),
    ]);
    const late = screenReducer(fresh, opened(0));
    expect(late).toBe(fresh);
    expect(shown(late)).toEqual(ids(rows(0, 9)));
    expect(late.header?.channel.name).toBe("lobby");
  });

  it("takes a fresh open over the one before, keeping the New line's marker", () => {
    const first = run([opened(0)]);
    const again = screenReducer(
      first,
      opened(first.log.channel.generation, {
        rows: rows(5, 12, 6),
        header: header({
          memberCount: 7,
          channel: create(ChannelSchema, {
            id: CHANNEL,
            name: "general",
            lastReadMessageId: id(11),
          }),
        }),
      }),
    );
    expect(shown(again)).toEqual(ids(rows(5, 12)));
    expect(again.header?.memberCount).toBe(7);
    expect(again.newAfter).toBe(id(3));
  });

  it("lands on the New line, where the rows draw one", () => {
    const state = run([opened(0)]);
    expect(state.landOn).toEqual({ newLine: true });
    const lines = (from: ChannelScreen) =>
      groupedRows(channelItems(from.log), from.newAfter, "me").filter(
        (row) => row.kind === "new",
      ).length;
    expect(lines(state)).toBe(1);
    // Nothing after the marker but the reader's own post, a quiet row and
    // a deleted one: no line, and nowhere to land.
    const read = run([
      opened(0, {
        rows: [
          ...rows(0, 4),
          message(id(4), { author: { id: "me" } }),
          message(id(5), { quiet: true }),
          message(id(6), { deleted: true }),
        ],
      }),
    ]);
    expect(lines(read)).toBe(0);
    expect(read.landOn).toBeNull();
  });

  // A full page with older rows before it, starting past the marker
  // (id(3)), with the server's count of what is unread.
  const fullPage = (unreadCount: number, messages = rows(4, 14)) =>
    opened(0, {
      rows: messages,
      header: header({
        channel: create(ChannelSchema, {
          id: CHANNEL,
          name: "general",
          lastReadMessageId: id(3),
          unreadCount,
        }),
      }),
    });

  it("lands on the New line when a full page holds all that is unread", () => {
    expect(run([fullPage(10)]).landOn).toEqual({ newLine: true });
  });

  it("opens at the newest edge when one more is unread before the page", () => {
    expect(run([fullPage(11)]).landOn).toBeNull();
  });

  it("lands on the New line of a page after the marker, short of the newest", () => {
    const res = page(rows(4, 14), { hasOlder: true, hasNewer: true });
    const state = run([{ ...fullPage(200), res } as ScreenAction]);
    expect(state.landOn).toEqual({ newLine: true });
    expect(state.log.channel.hasNewer).toBe(true);
  });

  it("leaves quiet rows out of what the page holds, as the server's count does", () => {
    const withQuiet = [
      ...rows(4, 13),
      message(id(13), { quiet: true, seq: 10n }),
    ];
    expect(run([fullPage(9, withQuiet)]).landOn).toEqual({ newLine: true });
    expect(run([fullPage(10, withQuiet)]).landOn).toBeNull();
  });

  it("lands on the New line above a whole channel with nothing read in it", () => {
    const whole = opened(0, { rows: rows(5, 15), hasOlder: false });
    expect(run([whole]).landOn).toEqual({ newLine: true });
  });

  it("lands where a screen opened at a message says, not on the New line", () => {
    for (const landOn of [{ id: id(7) }, "bottom"] as const)
      expect(run([opened(0, { landOn })]).landOn).toBe(landOn);
  });

  it("lands on the New line once: not after a fresh open, a refetch or an arrival", () => {
    const landed = run([opened(0), { type: "landed" }]);
    expect(landed.landOn).toBeNull();
    const later = run(
      [
        opened(landed.log.channel.generation, { rows: rows(5, 12, 6) }),
        { type: "header", header: header() },
        { type: "reconnected" },
        { type: "caughtUp", res: changes([message(id(12), { seq: 13n })]) },
        { type: "refreshed", res: page(rows(5, 13, 6)) },
        { type: "sent", message: message(id(13), { seq: 14n }) },
      ],
      landed,
    );
    expect(shown(later)).toContain(id(13));
    expect(later.landOn).toBeNull();
  });

  it("stays gone or ended when a load lands late", () => {
    const gone = run([
      {
        type: "event",
        event: event({ case: "channelDeleted", value: { channelId: CHANNEL } }),
      },
    ]);
    expect(gone.outcome).toBe("gone");
    expect(screenReducer(gone, opened(0))).toBe(gone);
    const ended = run([{ type: "failed", outcome: "ended" }]);
    expect(screenReducer(ended, opened(0))).toBe(ended);
  });
});

describe("older pages", () => {
  const ready = run([opened(0)]);

  it("grows the range under the view's generation, once at a time", () => {
    const paging = screenReducer(ready, { type: "pagingOlder" });
    expect(paging.loadingOlder).toBe(true);
    const grown = screenReducer(paging, {
      type: "paged",
      generation: ready.log.channel.generation,
      res: page(rows(0, 0), { hasOlder: false }),
    });
    expect(grown.loadingOlder).toBe(false);
    expect(grown.log.channel.hasOlder).toBe(false);
  });

  it("drops a page asked for under an older generation", () => {
    const stale = screenReducer(screenReducer(ready, { type: "pagingOlder" }), {
      type: "paged",
      generation: 0,
      res: page([message("m-old", { seq: 1n })], { hasOlder: false }),
    });
    expect(stale.loadingOlder).toBe(false);
    expect(shown(stale)).toEqual(shown(ready));
    expect(stale.log.channel.hasOlder).toBe(true);
    expect(
      screenReducer(screenReducer(ready, { type: "pagingOlder" }), {
        type: "pageFailed",
        generation: ready.log.channel.generation,
        at: 1000,
      }).loadingOlder,
    ).toBe(false);
  });

  it("remembers a failure until a page is next asked for, or lands", () => {
    const generation = ready.log.channel.generation;
    const failed = run(
      [{ type: "pagingOlder" }, { type: "pageFailed", generation, at: 1000 }],
      ready,
    );
    expect(failed.olderFailedAt).toBe(1000);
    expect(failed.newerFailedAt).toBeNull();
    const again = screenReducer(failed, { type: "pagingOlder" });
    expect(again.olderFailedAt).toBeNull();
    expect(again.loadingOlder).toBe(true);
    expect(
      screenReducer(again, { type: "pageFailed", generation, at: 2000 })
        .olderFailedAt,
    ).toBe(2000);
    expect(
      screenReducer(again, {
        type: "paged",
        generation,
        res: page(rows(0, 0), { hasOlder: false }),
      }).olderFailedAt,
    ).toBeNull();
  });

  it("says nothing of the range now shown for a failure under one replaced", () => {
    const failed = run(
      [
        { type: "pagingOlder" },
        {
          type: "pageFailed",
          generation: ready.log.channel.generation - 1,
          at: 1000,
        },
      ],
      ready,
    );
    expect(failed.loadingOlder).toBe(false);
    expect(failed.olderFailedAt).toBeNull();
  });

  it("forgets a failure when the range is replaced", () => {
    const generation = ready.log.channel.generation;
    const failed = run(
      [
        { type: "pageFailed", generation, at: 1000 },
        { type: "newerFailed", generation, at: 1000 },
      ],
      ready,
    );
    const jumped = screenReducer(failed, {
      type: "jumped",
      generation,
      res: page(rows(20, 30), { hasOlder: true, hasNewer: true }),
      landOn: { id: id(25) },
    });
    expect(jumped.olderFailedAt).toBeNull();
    expect(jumped.newerFailedAt).toBeNull();
    const reopened = screenReducer(failed, opened(generation));
    expect(reopened.olderFailedAt).toBeNull();
    expect(reopened.newerFailedAt).toBeNull();
  });
});

describe("jumping", () => {
  const ready = run([opened(0)]);

  it("replaces the range with the page around a message and lands on it", () => {
    const away = screenReducer(ready, {
      type: "jumped",
      generation: ready.log.channel.generation,
      res: page(rows(20, 70), { hasNewer: true }),
      landOn: { id: id(45) },
    });
    expect(shown(away)).toEqual(ids(rows(20, 70)));
    expect(away.log.channel.hasNewer).toBe(true);
    expect(away.log.channel.generation).toBe(ready.log.channel.generation + 1);
    expect(away.landOn).toEqual({ id: id(45) });
    expect(away.header).toBe(ready.header);
  });

  it("drops a jump answered under a stale generation", () => {
    const late = screenReducer(ready, {
      type: "jumped",
      generation: 0,
      res: page(rows(20, 70), { hasNewer: true }),
      landOn: { id: id(45) },
    });
    expect(late).toBe(ready);
  });

  it("opens at a message when the first page is the one around it", () => {
    const state = run([
      {
        type: "opened",
        generation: 0,
        header: header(),
        token: "t1",
        res: page(rows(20, 70), { hasNewer: true, channelSeq: 70 }),
        landOn: { id: id(45) },
      },
    ]);
    expect(shown(state)).toEqual(ids(rows(20, 70)));
    expect(state.landOn).toEqual({ id: id(45) });
    expect(state.log.channel.hasNewer).toBe(true);
  });

  it("lands without a page, and landing clears it", () => {
    const landing = screenReducer(ready, { type: "land", landOn: "bottom" });
    expect(landing.landOn).toBe("bottom");
    const done = screenReducer(landing, { type: "landed" });
    expect(done.landOn).toBeNull();
    expect(screenReducer(done, { type: "landed" })).toBe(done);
  });
});

describe("newer pages", () => {
  const away = screenReducer(run([opened(0)]), {
    type: "jumped",
    generation: 1,
    res: page(rows(20, 70), { hasNewer: true }),
    landOn: { id: id(45) },
  });

  it("grows the newest edge, and at the newest row the channel is live again", () => {
    const paging = screenReducer(away, { type: "pagingNewer" });
    expect(paging.loadingNewer).toBe(true);
    const grown = screenReducer(paging, {
      type: "pagedNewer",
      generation: away.log.channel.generation,
      res: page(rows(70, 100), { hasNewer: false }),
    });
    expect(grown.loadingNewer).toBe(false);
    expect(shown(grown)).toEqual(ids(rows(20, 100)));
    expect(grown.log.channel.hasNewer).toBe(false);
    expect(grown.log.channel.hasOlder).toBe(true);
  });

  it("drops a page asked for under an older generation, and a failure only stops the loading", () => {
    const stale = screenReducer(screenReducer(away, { type: "pagingNewer" }), {
      type: "pagedNewer",
      generation: 0,
      res: page(rows(70, 100), { hasNewer: false }),
    });
    expect(stale.loadingNewer).toBe(false);
    expect(shown(stale)).toEqual(shown(away));
    expect(stale.log.channel.hasNewer).toBe(true);
    const failed = screenReducer(screenReducer(away, { type: "pagingNewer" }), {
      type: "newerFailed",
      generation: away.log.channel.generation,
      at: 1000,
    });
    expect(failed.loadingNewer).toBe(false);
    expect(failed.newerFailedAt).toBe(1000);
    expect(shown(failed)).toEqual(shown(away));
    const replaced = run(
      [
        { type: "pagingNewer" },
        {
          type: "newerFailed",
          generation: away.log.channel.generation - 1,
          at: 1000,
        },
      ],
      away,
    );
    expect(replaced.loadingNewer).toBe(false);
    expect(replaced.newerFailedAt).toBeNull();
    const again = screenReducer(failed, { type: "pagingNewer" });
    expect(again.newerFailedAt).toBeNull();
    expect(
      screenReducer(again, {
        type: "pagedNewer",
        generation: away.log.channel.generation,
        res: page(rows(70, 80), { hasNewer: true }),
      }).newerFailedAt,
    ).toBeNull();
  });
});

describe("landing", () => {
  it("keeps a landing owed through an open that carries none", () => {
    const owed = run([{ type: "land", landOn: { id: id(5) } }]);
    expect(screenReducer(owed, opened(0)).landOn).toEqual({ id: id(5) });
  });

  it("refuses a jump or a landing once the channel is gone or ended", () => {
    const gone = run([
      {
        type: "event",
        event: event({ case: "channelDeleted", value: { channelId: CHANNEL } }),
      },
    ]);
    const ended = run([{ type: "failed", outcome: "ended" }]);
    for (const state of [gone, ended]) {
      expect(screenReducer(state, { type: "land", landOn: "bottom" })).toBe(
        state,
      );
      expect(
        screenReducer(state, {
          type: "jumped",
          generation: state.log.channel.generation,
          res: page(rows(20, 70), { hasNewer: true }),
          landOn: "bottom",
        }),
      ).toBe(state);
    }
  });
});

describe("arrivals beyond the range", () => {
  it("holds an arrival for the pill, shown once a newer page reaches the newest row", () => {
    const away = screenReducer(run([opened(0)]), {
      type: "jumped",
      generation: 1,
      res: page(rows(20, 70), { hasNewer: true }),
      landOn: { id: id(45) },
    });
    const counted = screenReducer(away, {
      type: "event",
      event: event({
        case: "messageCreated",
        value: message(id(300), { seq: 11n }),
      }),
    });
    expect(counted.log.channel.pendingNewer).toBe(1);
    expect(shown(counted)).toEqual(shown(away));
    const back = screenReducer(counted, {
      type: "pagedNewer",
      generation: counted.log.channel.generation,
      res: page(rows(70, 100), { hasNewer: false }),
    });
    expect(back.log.channel.pendingNewer).toBe(0);
    expect(back.log.channel.hasNewer).toBe(false);
    expect(shown(back)).toEqual([...ids(rows(20, 100)), id(300)]);
  });
});

describe("the cap", () => {
  it("pages older past the cap by letting the newest end go", () => {
    const full = run([
      {
        type: "opened",
        generation: 0,
        header: header(),
        token: "t1",
        res: page(rows(1000, 2990), { hasOlder: true, channelSeq: 1990 }),
      },
    ]);
    const over = screenReducer(screenReducer(full, { type: "pagingOlder" }), {
      type: "paged",
      generation: full.log.channel.generation,
      res: page(rows(900, 1000), { hasOlder: true }),
    });
    expect(shown(over)).toHaveLength(LOG_CAP);
    expect(shown(over)[0]).toBe(id(900));
    expect(over.log.channel.hasNewer).toBe(true);
    expect(over.log.channel.hasOlder).toBe(true);
    expect(over.loadingOlder).toBe(false);
  });
});

describe("outcomes", () => {
  it("shows a failure before the channel opened, and a retry clears it", () => {
    const failed = run([{ type: "failed", outcome: "failed" }]);
    expect(failed.outcome).toBe("failed");
    expect(run([{ type: "retried" }], failed).outcome).toBeNull();
  });

  it("keeps what is shown when a load can't reach the server", () => {
    const ready = run([opened(0)]);
    expect(screenReducer(ready, { type: "failed", outcome: "failed" })).toBe(
      ready,
    );
    expect(
      screenReducer(ready, { type: "failed", outcome: "gone" }).outcome,
    ).toBe("gone");
    expect(
      screenReducer(ready, { type: "failed", outcome: "ended" }).outcome,
    ).toBe("ended");
  });

  it("is gone when the channel is deleted before its first page, not another", () => {
    const other = run([
      {
        type: "event",
        event: event({ case: "channelDeleted", value: { channelId: "c2" } }),
      },
    ]);
    expect(other.outcome).toBeNull();
    const gone = run(
      [
        {
          type: "event",
          event: event({
            case: "channelDeleted",
            value: { channelId: CHANNEL },
          }),
        },
      ],
      other,
    );
    expect(gone.outcome).toBe("gone");
  });

  it("is gone when the reader loses the channel once open", () => {
    const state = run([
      opened(0),
      {
        type: "event",
        event: event({
          case: "memberRemoved",
          value: { spaceId: "s1", userId: "me" },
        }),
      },
    ]);
    expect(state.outcome).toBe("gone");
  });
});

describe("events", () => {
  it("keeps an event seen while the first page is out, and owes a catch-up when the page predates it", () => {
    const early = run([
      {
        type: "event",
        event: event({
          case: "messageCreated",
          value: message(id(10), { seq: 11n }),
        }),
      },
    ]);
    expect(early.log.needsCatchUp).toBe(false);
    expect(early.log.rows.has(id(10))).toBe(true);
    const state = screenReducer(early, opened(0));
    expect(shown(state)).toEqual(ids(rows(0, 11)));
    expect(state.log.needsCatchUp).toBe(true);
  });

  it("applies the next seq and owes a catch-up past a gap, which caughtUp settles", () => {
    const ready = run([opened(0)]);
    const next = screenReducer(ready, {
      type: "event",
      event: event({
        case: "messageCreated",
        value: message(id(10), { seq: 11n }),
      }),
    });
    expect(next.log.seq).toBe(11);
    expect(next.log.needsCatchUp).toBe(false);
    const gapped = screenReducer(next, {
      type: "event",
      event: event({
        case: "messageCreated",
        value: message(id(12), { seq: 13n }),
      }),
    });
    expect(gapped.log.needsCatchUp).toBe(true);
    const caught = screenReducer(gapped, {
      type: "caughtUp",
      res: changes(
        [message(id(11), { seq: 12n }), message(id(12), { seq: 13n })],
        { channelSeq: 13 },
      ),
    });
    expect(caught.log.seq).toBe(13);
    expect(caught.log.needsCatchUp).toBe(false);
    expect(shown(caught)).toEqual(ids(rows(0, 13)));
  });

  it("owes a catch-up after a reconnect", () => {
    const state = run([opened(0), { type: "reconnected" }]);
    expect(state.log.needsCatchUp).toBe(true);
  });

  it("follows a rename, and a header fetched again replaces the one held", () => {
    const renamed = run([
      opened(0),
      {
        type: "event",
        event: event({
          case: "channelUpdated",
          value: create(ChannelSchema, { id: CHANNEL, name: "lobby" }),
        }),
      },
    ]);
    expect(renamed.header?.channel.name).toBe("lobby");
    const refreshed = screenReducer(renamed, {
      type: "header",
      header: header({ memberCount: 9 }),
    });
    expect(refreshed.header?.memberCount).toBe(9);
    expect(refreshed.newAfter).toBe(id(3));
    // Before the channel opened there is no header to replace.
    expect(
      screenReducer(emptyScreen(CHANNEL), { type: "header", header: header() })
        .header,
    ).toBeNull();
  });

  it("is the same state for an event about something else", () => {
    const ready = run([opened(0)]);
    expect(
      screenReducer(ready, {
        type: "event",
        event: event({ case: "channelRead", value: { channelId: "c2" } }),
      }),
    ).toBe(ready);
  });
});

describe("the reader's own send", () => {
  const ready = run([opened(0)]);
  // The reader's message, as the server answers it and as its event
  // carries it: the same row at the same seq.
  const mine = message(id(10), { seq: 11n, content: "mine" });
  const sent: ScreenAction = { type: "sent", message: mine };
  const created: ScreenAction = {
    type: "event",
    event: event({ case: "messageCreated", value: mine }),
  };

  it("shows the answer's row once when it lands before the event", () => {
    const answered = screenReducer(ready, sent);
    expect(shown(answered)).toEqual(ids(rows(0, 11)));
    // The answer is a row, not a change seen: the position waits for the
    // event, which then arrives as the next seq and is not a gap.
    expect(answered.log.seq).toBe(10);
    expect(answered.log.needsCatchUp).toBe(false);
    const both = screenReducer(answered, created);
    expect(shown(both)).toEqual(ids(rows(0, 11)));
    expect(both.log.seq).toBe(11);
    expect(both.log.needsCatchUp).toBe(false);
  });

  it("shows the row once when the event lands first, the server's copy winning the tie", () => {
    const eventFirst = screenReducer(ready, {
      type: "event",
      event: event({
        case: "messageCreated",
        value: message(id(10), { seq: 11n, content: "the event's copy" }),
      }),
    });
    const both = screenReducer(eventFirst, sent);
    expect(shown(both)).toEqual(ids(rows(0, 11)));
    expect(both.log.rows.get(id(10))?.content).toBe("mine");
    expect(both.log.seq).toBe(11);
    expect(both.log.needsCatchUp).toBe(false);
  });

  it("merges an answer that lands across a reconnect, which the catch-up then surrounds", () => {
    // The socket dropped after the send went out; someone else wrote
    // id(10) at 11 meanwhile, unseen, and the answer carries 12.
    const late = message(id(11), { seq: 12n, content: "mine" });
    const state = run(
      [{ type: "reconnected" }, { type: "sent", message: late }],
      ready,
    );
    expect(shown(state)).toEqual([...ids(rows(0, 10)), id(11)]);
    expect(state.log.needsCatchUp).toBe(true);
    expect(state.log.seq).toBe(10);
    const caught = screenReducer(state, {
      type: "caughtUp",
      res: changes([message(id(10), { seq: 11n }), late], { channelSeq: 12 }),
    });
    expect(shown(caught)).toEqual(ids(rows(0, 12)));
    expect(caught.log.seq).toBe(12);
    expect(caught.log.needsCatchUp).toBe(false);
  });

  it("is the same state for another channel's row", () => {
    const elsewhere = message(id(10), { seq: 11n, channelId: "c2" });
    expect(screenReducer(ready, { type: "sent", message: elsewhere })).toBe(
      ready,
    );
  });

  it("merges an answer under a fresh open, being a row and not a page", () => {
    // Opened again after a reconnect while the send was out: the range
    // was replaced (generation 2), and the answer still lands in it.
    const reopened = screenReducer(
      ready,
      opened(ready.log.channel.generation, { rows: rows(5, 10, 6) }),
    );
    const state = screenReducer(reopened, sent);
    expect(shown(state)).toEqual(ids(rows(5, 11)));
  });
});

describe("the reader's own reaction", () => {
  const ready = run([opened(0)]);
  // id(5) stands at seq 6 in the page; the toggle is made on that copy.
  const target = id(5);
  const seq = 6n;
  const thumbs = (...userIds: string[]) =>
    create(ReactionSchema, { emoji: "👍", userIds });
  const reacted: ScreenAction = {
    type: "reacted",
    messageId: target,
    seq,
    reactions: [thumbs("me")],
  };
  const rowOf = (state: ChannelScreen) => state.log.rows.get(target);

  it("writes the toggle to the held row at its own seq, and the event that follows replaces it", () => {
    const patched = screenReducer(ready, reacted);
    expect(rowOf(patched)?.reactions).toEqual([thumbs("me")]);
    expect(rowOf(patched)?.seq).toBe(seq);
    expect(patched.log.seq).toBe(10);
    expect(shown(patched)).toEqual(shown(ready));
    const settled = screenReducer(patched, {
      type: "event",
      event: event({
        case: "reactionsChanged",
        value: {
          channelId: CHANNEL,
          messageId: target,
          reactions: [thumbs("them", "me")],
          seq: 11n,
        },
      }),
    });
    expect(rowOf(settled)?.reactions).toEqual([thumbs("them", "me")]);
    expect(rowOf(settled)?.seq).toBe(11n);
    expect(settled.log.seq).toBe(11);
  });

  it("takes the answer's row over the patch, the event then being nothing new", () => {
    const answer = message(target, { seq: 11n, reactions: [thumbs("me")] });
    const answered = run([reacted, { type: "sent", message: answer }], ready);
    expect(rowOf(answered)).toMatchObject({
      seq: 11n,
      reactions: [thumbs("me")],
    });
    const both = screenReducer(answered, {
      type: "event",
      event: event({
        case: "reactionsChanged",
        value: {
          channelId: CHANNEL,
          messageId: target,
          reactions: [thumbs("me")],
          seq: 11n,
        },
      }),
    });
    expect(rowOf(both)?.reactions).toEqual([thumbs("me")]);
    expect(both.log.seq).toBe(11);
    expect(both.log.needsCatchUp).toBe(false);
  });

  it("reverts a refusal with the reactions from before, unless the row has moved on", () => {
    const revert: ScreenAction = { ...reacted, reactions: [] };
    const reverted = run([reacted, revert], ready);
    expect(rowOf(reverted)?.reactions).toEqual([]);
    expect(rowOf(reverted)?.seq).toBe(seq);
    // Someone else's reaction landed between the patch and the refusal:
    // the row carries the server's list, which the revert must not undo.
    const moved = run(
      [
        reacted,
        {
          type: "event",
          event: event({
            case: "reactionsChanged",
            value: {
              channelId: CHANNEL,
              messageId: target,
              reactions: [thumbs("them")],
              seq: 11n,
            },
          }),
        },
      ],
      ready,
    );
    expect(screenReducer(moved, revert)).toBe(moved);
    expect(rowOf(moved)?.reactions).toEqual([thumbs("them")]);
  });

  it("is the same state for a row not held, or not at that seq", () => {
    expect(screenReducer(ready, { ...reacted, messageId: "m-elsewhere" })).toBe(
      ready,
    );
    expect(screenReducer(ready, { ...reacted, seq: 5n })).toBe(ready);
  });
});

describe("the reader's own pin", () => {
  const ready = run([opened(0)]);
  const target = id(5);
  const seq = 6n;
  const pinned: ScreenAction = {
    type: "pinned",
    messageId: target,
    seq,
    pinned: true,
  };
  const rowOf = (state: ChannelScreen) => state.log.rows.get(target);
  const pinEvent = (value: boolean, eventSeq: bigint): ScreenAction => ({
    type: "event",
    event: event({
      case: "messagePinned",
      value: {
        channelId: CHANNEL,
        messageId: target,
        pinned: value,
        seq: eventSeq,
      },
    }),
  });

  it("marks the held row at its own seq, and the event that follows replaces it", () => {
    const patched = screenReducer(ready, pinned);
    expect(rowOf(patched)).toMatchObject({ pinned: true, seq });
    expect(patched.log.seq).toBe(10);
    expect(shown(patched)).toEqual(shown(ready));
    const settled = screenReducer(patched, pinEvent(true, 11n));
    expect(rowOf(settled)).toMatchObject({ pinned: true, seq: 11n });
    expect(settled.log.seq).toBe(11);
  });

  it("reverts a refusal, unless the row has moved on", () => {
    const revert: ScreenAction = { ...pinned, pinned: false };
    expect(rowOf(run([pinned, revert], ready))).toMatchObject({
      pinned: false,
      seq,
    });
    // Someone else unpinned it between the patch and the refusal: the row
    // carries the server's flag, which the revert must not undo.
    const moved = run([pinned, pinEvent(false, 11n)], ready);
    expect(screenReducer(moved, revert)).toBe(moved);
    expect(rowOf(moved)?.pinned).toBe(false);
  });

  it("is the same state for a row not held, not at that seq, or already so", () => {
    expect(screenReducer(ready, { ...pinned, messageId: "m-elsewhere" })).toBe(
      ready,
    );
    expect(screenReducer(ready, { ...pinned, seq: 5n })).toBe(ready);
    const once = screenReducer(ready, pinned);
    expect(screenReducer(once, pinned)).toBe(once);
  });
});

describe("the reader's own delete", () => {
  const ready = run([opened(0)]);
  const target = id(5);
  const deleted: ScreenAction = { type: "deleted", messageId: target };

  it("hides the row at once as a tombstone at its own seq, which the event then replaces", () => {
    const gone = screenReducer(ready, deleted);
    expect(shown(gone)).toEqual(
      ids(rows(0, 10)).filter((rowId) => rowId !== target),
    );
    expect(gone.log.rows.get(target)).toMatchObject({ deleted: true, seq: 6n });
    expect(gone.log.seq).toBe(10);
    const settled = screenReducer(gone, {
      type: "event",
      event: event({
        case: "messageDeleted",
        value: { channelId: CHANNEL, messageId: target, seq: 11n },
      }),
    });
    expect(shown(settled)).toEqual(shown(gone));
    expect(settled.log.rows.get(target)).toMatchObject({
      deleted: true,
      seq: 11n,
    });
    expect(settled.log.seq).toBe(11);
  });

  it("takes the message's pin rows with it, at their own seq", () => {
    const pinRow = message(id(20), {
      seq: 11n,
      quiet: true,
      event: { kind: { case: "pin", value: {} } },
      reference: { messageId: target, author: { id: "them" }, preview: "hi" },
    });
    const pinned = run([{ type: "sent", message: pinRow }], ready);
    expect(shown(pinned)).toContain(id(20));
    const gone = screenReducer(pinned, deleted);
    expect(shown(gone)).not.toContain(id(20));
    expect(gone.log.rows.get(id(20))).toMatchObject({
      deleted: true,
      seq: 11n,
    });
  });

  it("leaves a root with a thread summary to the server's update, and a row not held alone", () => {
    const rooted = run(
      [
        {
          type: "sent",
          message: message(target, { seq: 6n, thread: { replyCount: 2 } }),
        },
      ],
      ready,
    );
    expect(screenReducer(rooted, deleted)).toBe(rooted);
    expect(
      screenReducer(ready, { type: "deleted", messageId: "m-elsewhere" }),
    ).toBe(ready);
    const once = screenReducer(ready, deleted);
    expect(screenReducer(once, deleted)).toBe(once);
  });
});

describe("a whole thread deleted by the reader", () => {
  const target = id(5);
  const rooted = run(
    [
      {
        type: "sent",
        message: message(target, { seq: 6n, thread: { replyCount: 2 } }),
      },
    ],
    run([opened(0)]),
  );
  const deleted: ScreenAction = { type: "threadDeleted", rootId: target };
  const rootDeleted = (seq: bigint): ScreenAction => ({
    type: "event",
    event: event({
      case: "messageDeleted",
      value: { channelId: CHANNEL, messageId: target, seq },
    }),
  });

  it("hides the root and its replies line at once, at its own seq", () => {
    expect(shown(rooted)).toContain(target);
    const gone = screenReducer(rooted, deleted);
    expect(shown(gone)).toEqual(
      ids(rows(0, 10)).filter((rowId) => rowId !== target),
    );
    const held = gone.log.rows.get(target);
    expect(held).toMatchObject({ deleted: true, seq: 6n });
    expect(held?.thread).toBeUndefined();
    expect(gone.log.seq).toBe(10);
  });

  it("is replaced by the root's event, past the replies' seqs, which owes the catch-up", () => {
    const gone = screenReducer(rooted, deleted);
    const settled = screenReducer(gone, rootDeleted(13n));
    expect(shown(settled)).toEqual(shown(gone));
    const held = settled.log.rows.get(target);
    expect(held).toMatchObject({ deleted: true, seq: 13n });
    expect(held?.thread).toBeUndefined();
    expect(settled.log.needsCatchUp).toBe(true);
  });

  it("changes nothing when the event came first, or a second time", () => {
    const settled = screenReducer(rooted, rootDeleted(13n));
    expect(screenReducer(settled, deleted)).toBe(settled);
    const once = screenReducer(rooted, deleted);
    expect(screenReducer(once, deleted)).toBe(once);
  });

  it("takes a placeholder root's line, and the root's pin rows, with it", () => {
    const pinRow = message(id(20), {
      seq: 11n,
      quiet: true,
      event: { kind: { case: "pin", value: {} } },
      reference: { messageId: target, author: { id: "them" }, preview: "hi" },
    });
    const placeholder = run(
      [
        {
          type: "sent",
          message: message(target, {
            seq: 12n,
            deleted: true,
            thread: { replyCount: 2 },
          }),
        },
        { type: "sent", message: pinRow },
      ],
      rooted,
    );
    expect(shown(placeholder)).toContain(target);
    expect(shown(placeholder)).toContain(id(20));
    const gone = screenReducer(placeholder, deleted);
    expect(shown(gone)).not.toContain(target);
    expect(shown(gone)).not.toContain(id(20));
    expect(gone.log.rows.get(id(20))).toMatchObject({
      deleted: true,
      seq: 11n,
    });
  });

  it("leaves a root that isn't held alone", () => {
    expect(
      screenReducer(rooted, { type: "threadDeleted", rootId: "m-elsewhere" }),
    ).toBe(rooted);
  });
});

describe("a thread over the channel", () => {
  const root = id(5);
  const summary = () =>
    create(ThreadSummarySchema, {
      replyCount: 2,
      unreadCount: 1,
      participating: true,
    });
  const withSummary = rows(0, 10).map((row) =>
    row.id === root ? { ...row, thread: summary() } : row,
  );
  const ready = run([opened(0, { rows: withSummary })]);
  const reply = (index: number, seq: number) =>
    message(`r${index}`, {
      threadRootId: root,
      inChannel: false,
      seq: BigInt(seq),
    });
  const threadPage = (replies = [reply(1, 11), reply(2, 12)]) =>
    page(replies, { hasOlder: false, channelSeq: 12 });
  const openThread = (
    from = ready,
    init: {
      root?: Message;
      rootChanged?: boolean;
      newAfter?: string;
      lastAtOpening?: string;
      res?: ListMessagesResponse;
    } = {},
  ) =>
    run(
      [
        { type: "threadOpening", rootId: root },
        {
          type: "threadOpened",
          newAfter: null,
          epoch: 1,
          rootId: root,
          generation: 0,
          res: threadPage(),
          ...init,
        },
      ],
      from,
    );

  it("opens on its root and its replies, the channel's rows untouched", () => {
    const state = openThread();
    expect(ids(threadItems(state.log, root))).toEqual([root, "r1", "r2"]);
    expect(shown(state)).toEqual(ids(rows(0, 10)));
    expect(state.threads[root]).toEqual({
      outcome: null,
      loadingOlder: false,
      loadingNewer: false,
      olderFailedAt: null,
      newerFailedAt: null,
      newAfter: null,
      lastAtOpening: "",
      epoch: 1,
    });
  });

  it("keeps its newest reply as it opened when the newest page takes the range's place", () => {
    const opened = openThread(ready, { lastAtOpening: "r9" });
    expect(opened.threads[root].lastAtOpening).toBe("r9");
    const latest = screenReducer(opened, {
      type: "threadOpened",
      newAfter: null,
      epoch: 1,
      rootId: root,
      generation: opened.log.threads[root].generation,
      res: page([reply(3, 13)], { hasOlder: true, channelSeq: 13 }),
    });
    expect(ids(threadItems(latest.log, root))).toEqual([root, "r3"]);
    expect(latest.threads[root].lastAtOpening).toBe("r9");
  });

  it("drops a page for a thread no screen has open", () => {
    const state = screenReducer(ready, {
      type: "threadOpened",
      newAfter: null,
      epoch: 1,
      rootId: root,
      generation: 0,
      res: threadPage(),
    });
    expect(state).toBe(ready);
    const closed = run(
      [
        { type: "threadOpening", rootId: root },
        { type: "threadClosed", rootId: root },
        {
          type: "threadOpened",
          newAfter: null,
          epoch: 1,
          rootId: root,
          generation: 0,
          res: threadPage(),
        },
      ],
      ready,
    );
    expect(closed.log.threads[root]).toBeUndefined();
    expect(closed.log.rows.has("r1")).toBe(false);
  });

  it("takes a fetched root it didn't hold, with the reader's half of its summary", () => {
    const empty = run([opened(0, { rows: rows(0, 3) })]);
    const fetched = message(root, { seq: 6n, thread: summary() });
    const state = openThread(empty, { root: fetched });
    expect(ids(threadItems(state.log, root))).toEqual([root, "r1", "r2"]);
    expect(state.log.rows.get(root)?.thread?.unreadCount).toBe(1);
  });

  it("goes live, and closing it lets go of its replies but not the root the channel shows", () => {
    const live = screenReducer(openThread(), {
      type: "event",
      event: event({ case: "messageCreated", value: reply(3, 13) }),
    });
    expect(ids(threadItems(live.log, root))).toEqual([root, "r1", "r2", "r3"]);
    const closed = screenReducer(live, { type: "threadClosed", rootId: root });
    expect(closed.threads[root]).toBeUndefined();
    expect(closed.log.threads[root]).toBeUndefined();
    expect(closed.log.rows.has("r3")).toBe(false);
    expect(shown(closed)).toEqual(ids(rows(0, 10)));
  });

  it("pages older replies under the thread's generation", () => {
    const state = run(
      [
        { type: "threadOpening", rootId: root },
        {
          type: "threadOpened",
          newAfter: null,
          epoch: 1,
          rootId: root,
          generation: 0,
          res: page([reply(2, 12)], { hasOlder: true, channelSeq: 12 }),
        },
        { type: "threadPagingOlder", rootId: root },
      ],
      ready,
    );
    expect(state.threads[root].loadingOlder).toBe(true);
    const grown = screenReducer(state, {
      type: "threadPaged",
      epoch: 1,
      rootId: root,
      generation: state.log.threads[root].generation,
      res: page([reply(1, 11)], { hasOlder: false }),
    });
    expect(ids(threadItems(grown.log, root))).toEqual([root, "r1", "r2"]);
    expect(grown.threads[root].loadingOlder).toBe(false);
    expect(grown.log.threads[root].hasOlder).toBe(false);
  });

  it("remembers a failed page of replies until one is next asked for, for this opening only", () => {
    const paging = run(
      [
        { type: "threadOpening", rootId: root },
        {
          type: "threadOpened",
          newAfter: null,
          epoch: 1,
          rootId: root,
          generation: 0,
          res: page([reply(2, 12)], { hasOlder: true, channelSeq: 12 }),
        },
        { type: "threadPagingOlder", rootId: root },
      ],
      ready,
    );
    const generation = paging.log.threads[root].generation;
    const failed = screenReducer(paging, {
      type: "threadPageFailed",
      rootId: root,
      epoch: 1,
      generation,
      at: 1000,
    });
    expect(failed.threads[root].loadingOlder).toBe(false);
    expect(failed.threads[root].olderFailedAt).toBe(1000);
    expect(
      screenReducer(failed, { type: "threadPagingOlder", rootId: root })
        .threads[root].olderFailedAt,
    ).toBeNull();
    const earlier = screenReducer(paging, {
      type: "threadPageFailed",
      rootId: root,
      epoch: 0,
      generation,
      at: 1000,
    });
    expect(earlier.threads[root].loadingOlder).toBe(false);
    expect(earlier.threads[root].olderFailedAt).toBeNull();
  });

  it("keeps what it shows when the server can't be reached, and says when its root is gone", () => {
    const failed = run(
      [
        { type: "threadOpening", rootId: root },
        { type: "threadFailed", rootId: root, outcome: "failed" },
      ],
      ready,
    );
    expect(failed.threads[root].outcome).toBe("failed");
    expect(
      screenReducer(failed, { type: "threadOpening", rootId: root }).threads[
        root
      ].outcome,
    ).toBeNull();
    const open = openThread();
    expect(
      screenReducer(open, {
        type: "threadFailed",
        rootId: root,
        outcome: "failed",
      }),
    ).toBe(open);
    expect(
      screenReducer(open, {
        type: "threadFailed",
        rootId: root,
        outcome: "gone",
      }).threads[root].outcome,
    ).toBe("gone");
  });

  it("clears its unread count and moves the marker when read, here or on another device", () => {
    const read = screenReducer(openThread(), {
      type: "threadRead",
      rootId: root,
      lastReadMessageId: "r2",
      whole: false,
    });
    expect(read.log.rows.get(root)?.thread).toMatchObject({
      unreadCount: 0,
      lastReadMessageId: "r2",
    });
    const elsewhere = screenReducer(openThread(), {
      type: "event",
      event: event({
        case: "threadRead",
        value: {
          channelId: CHANNEL,
          rootMessageId: root,
          lastReadMessageId: "r2",
        },
      }),
    });
    expect(elsewhere.log.rows.get(root)?.thread).toMatchObject({
      unreadCount: 0,
      lastReadMessageId: "r2",
    });
    const kept = run(
      [
        { type: "threadMuted", rootId: root, muted: true },
        { type: "threadMuted", rootId: root, muted: false },
        {
          type: "event",
          event: event({ case: "messageCreated", value: reply(3, 11) }),
        },
        { type: "event", event: changed(3, "them", 12) },
      ],
      elsewhere,
    );
    expect(
      kept.log.rows.get(root)?.thread,
      "a mute, an unmute and a new reply leave the marker",
    ).toMatchObject({
      replyCount: 3,
      muted: false,
      unreadCount: 1,
      lastReadMessageId: "r2",
    });
    expect(
      screenReducer(ready, {
        type: "event",
        event: event({
          case: "threadRead",
          value: { channelId: "c2", rootMessageId: root },
        }),
      }),
    ).toBe(ready);
  });

  it("still counts a reply after the one it was read up to", () => {
    const arrived = run(
      [
        {
          type: "event",
          event: event({ case: "messageCreated", value: reply(3, 13) }),
        },
        { type: "event", event: changed(3, "them", 14) },
      ],
      openThread(),
    );
    const read = (lastReadMessageId: string) =>
      screenReducer(arrived, {
        type: "threadRead",
        rootId: root,
        lastReadMessageId,
        whole: false,
      }).log.rows.get(root)?.thread?.unreadCount;
    expect(read("r2")).toBe(1);
    expect(read("r3")).toBe(0);
  });

  it("does not count a reply read before its summary came", () => {
    const at = (lastReadMessageId: string) =>
      run(
        [
          {
            type: "threadRead",
            rootId: root,
            lastReadMessageId: "r2",
            whole: false,
          },
          {
            type: "event",
            event: event({ case: "messageCreated", value: reply(3, 13) }),
          },
          {
            type: "threadRead",
            rootId: root,
            lastReadMessageId,
            whole: false,
          },
          { type: "event", event: changed(3, "them", 14) },
        ],
        openThread(),
      ).log.rows.get(root)?.thread?.unreadCount;
    expect(at("r3")).toBe(0);
    expect(at("r2")).toBe(1);
  });

  it("keeps the count, for the server to settle, where not every reply is held", () => {
    const read = (from: ChannelScreen, lastReadMessageId: string) => {
      const next = screenReducer(from, {
        type: "event",
        event: event({
          case: "threadRead",
          value: { channelId: CHANNEL, rootMessageId: root, lastReadMessageId },
        }),
      });
      return {
        unsure: readLeavesUnsure(from, root, lastReadMessageId, false),
        thread: next.log.rows.get(root)?.thread,
      };
    };
    // The channel alone holds none of the thread's replies.
    expect(read(ready, "r1")).toMatchObject({
      unsure: true,
      thread: { unreadCount: 1, lastReadMessageId: "r1" },
    });
    // The open thread holds them all.
    expect(read(openThread(), "r2")).toMatchObject({
      unsure: false,
      thread: { unreadCount: 0 },
    });
    expect(read(openThread(), "r1")).toMatchObject({
      unsure: false,
      thread: { unreadCount: 1 },
    });
    // One whose range starts after the marker, with older replies to load.
    const part = openThread(ready, {
      res: page([reply(2, 12)], { hasOlder: true, channelSeq: 12 }),
    });
    expect(read(part, "r1").unsure).toBe(true);
    expect(read(part, "r2")).toMatchObject({
      unsure: false,
      thread: { unreadCount: 0 },
    });
  });

  it("stops counting a deleted reply, or leaves it for the server to settle", () => {
    // Read up to r2; r3 arrives, and is deleted.
    const arrive = (from: ChannelScreen) =>
      run(
        [
          {
            type: "threadRead",
            rootId: root,
            lastReadMessageId: "r2",
            whole: true,
          },
          {
            type: "event",
            event: event({ case: "messageCreated", value: reply(3, 13) }),
          },
          { type: "event", event: changed(3, "them", 14) },
        ],
        from,
      );
    const gone = (from: ChannelScreen) => {
      const next = run(
        [
          {
            type: "event",
            event: event({
              case: "messageDeleted",
              value: {
                messageId: "r3",
                channelId: CHANNEL,
                threadRootId: root,
                seq: 15n,
              },
            }),
          },
          { type: "event", event: changed(2, "them", 16) },
        ],
        from,
      );
      return {
        unsure: deleteLeavesUnsure(from, next, root),
        count: next.log.rows.get(root)?.thread?.unreadCount,
      };
    };
    const open = arrive(openThread());
    expect(open.log.rows.get(root)?.thread?.unreadCount).toBe(1);
    expect(deleteLeavesUnsure(ready, open, root)).toBe(false);
    expect(gone(open)).toEqual({ unsure: false, count: 0 });
    expect(gone(arrive(ready))).toEqual({ unsure: true, count: 1 });
  });

  it("takes the server's count as it opens", () => {
    const served = message(root, {
      seq: ready.log.rows.get(root)?.seq,
      thread: { replyCount: 2, participating: true, lastReadMessageId: "r2" },
    });
    expect(
      openThread(ready, { root: served }).log.rows.get(root)?.thread,
    ).toMatchObject({ unreadCount: 0, lastReadMessageId: "r2" });
  });

  it("is read by a move to the newest reply, whatever is held", () => {
    expect(readLeavesUnsure(ready, root, "r2", true)).toBe(false);
    const read = screenReducer(ready, {
      type: "threadRead",
      rootId: root,
      lastReadMessageId: "r2",
      whole: true,
    });
    expect(read.log.rows.get(root)?.thread?.unreadCount).toBe(0);
  });

  it("takes the server's marker as it opens, forward only", () => {
    const from = (held: string, lastReadMessageId: string) => {
      const marked = screenReducer(ready, {
        type: "threadRead",
        rootId: root,
        lastReadMessageId: held,
        whole: false,
      });
      const served = message(root, {
        seq: 1n,
        thread: { replyCount: 2, lastReadMessageId },
      });
      return openThread(marked, {
        root: served,
        rootChanged: true,
      }).log.rows.get(root)?.thread?.lastReadMessageId;
    };
    expect(from("", "r1")).toBe("r1");
    expect(from("r2", "r1")).toBe("r2");
  });

  it("keeps the marker it opened by for its New line once read", () => {
    const read = screenReducer(openThread(ready, { newAfter: "r1" }), {
      type: "threadRead",
      rootId: root,
      lastReadMessageId: "r2",
      whole: false,
    });
    expect(read.log.rows.get(root)?.thread?.lastReadMessageId).toBe("r2");
    expect(read.threads[root].newAfter).toBe("r1");
  });

  it("pages newer replies from a page short of its newest, until it is live", () => {
    const short = run(
      [
        { type: "threadOpening", rootId: root },
        {
          type: "threadOpened",
          newAfter: "",
          rootId: root,
          epoch: 1,
          generation: 0,
          res: page([reply(1, 11), reply(2, 12)], {
            hasOlder: false,
            hasNewer: true,
            channelSeq: 14,
          }),
        },
        { type: "threadPagingNewer", rootId: root },
      ],
      ready,
    );
    expect(short.threads[root].loadingNewer).toBe(true);
    const { generation } = short.log.threads[root];
    const failed = screenReducer(short, {
      type: "threadNewerFailed",
      rootId: root,
      epoch: 1,
      generation,
      at: 7,
    });
    expect(failed.threads[root]).toMatchObject({
      loadingNewer: false,
      newerFailedAt: 7,
    });
    const paged = (epoch: number): ScreenAction => ({
      type: "threadPagedNewer",
      rootId: root,
      epoch,
      generation,
      res: page([reply(3, 13)], { hasNewer: false }),
    });
    expect(screenReducer(failed, paged(9))).toBe(failed);
    const live = run(
      [{ type: "threadPagingNewer", rootId: root }, paged(1)],
      failed,
    );
    expect(ids(threadItems(live.log, root))).toEqual([root, "r1", "r2", "r3"]);
    expect(live.log.threads[root].hasNewer).toBe(false);
    expect(live.threads[root]).toMatchObject({
      loadingNewer: false,
      newerFailedAt: null,
    });
  });

  it("drops an older page asked for before the thread closed and opened again", () => {
    // Opened (epoch 1) with older replies; a page goes out; the screen
    // leaves and a new one opens the thread again (epoch 2) on a fresh
    // view at the same generation. The old page must not land.
    const first = run(
      [
        { type: "threadOpening", rootId: root },
        {
          type: "threadOpened",
          newAfter: null,
          rootId: root,
          epoch: 1,
          generation: 0,
          res: page([reply(2, 12)], { hasOlder: true, channelSeq: 12 }),
        },
      ],
      ready,
    );
    const generation = first.log.threads[root].generation;
    const again = run(
      [
        { type: "threadClosed", rootId: root },
        { type: "threadOpening", rootId: root },
        {
          type: "threadOpened",
          newAfter: null,
          rootId: root,
          epoch: 2,
          generation: 0,
          res: page([reply(4, 14)], { hasOlder: true, channelSeq: 14 }),
        },
      ],
      first,
    );
    expect(again.threads[root].epoch).toBe(2);
    expect(again.log.threads[root].generation).toBe(generation);
    const late = screenReducer(again, {
      type: "threadPaged",
      rootId: root,
      epoch: 1,
      generation,
      res: page([reply(1, 11)], { hasOlder: false }),
    });
    expect(late).toBe(again);
    expect(late.log.threads[root].hasOlder).toBe(true);
  });

  const changed = (replyCount: number, lastBy: string, seq: number) =>
    event({
      case: "threadChanged",
      value: {
        channelId: CHANNEL,
        rootMessageId: root,
        seq: BigInt(seq),
        thread: { replyCount: replyCount, recentAuthors: [{ id: lastBy }] },
      },
    });

  it("counts a reply by someone else in a thread the reader is in, not their own", () => {
    const more = screenReducer(ready, {
      type: "event",
      event: changed(3, "them", 11),
    });
    expect(more.log.rows.get(root)?.thread).toMatchObject({
      replyCount: 3,
      unreadCount: 2,
      participating: true,
    });
    const mine = screenReducer(more, {
      type: "event",
      event: changed(4, "me", 12),
    });
    expect(mine.log.rows.get(root)?.thread?.unreadCount).toBe(2);
    // The same event again is stale: counted once.
    expect(
      screenReducer(mine, { type: "event", event: changed(4, "me", 12) }),
    ).toBe(mine);
  });

  it("counts the reader in when a reply names them", () => {
    const outside = run([
      opened(0, {
        rows: rows(0, 10).map((row) =>
          row.id === root
            ? { ...row, thread: create(ThreadSummarySchema, { replyCount: 2 }) }
            : row,
        ),
      }),
    ]);
    const unnamed = screenReducer(outside, {
      type: "event",
      event: changed(3, "them", 11),
    });
    expect(unnamed.log.rows.get(root)?.thread?.unreadCount).toBe(0);
    const named = run(
      [
        {
          type: "event",
          event: event({
            case: "messageCreated",
            value: message("r9", {
              threadRootId: root,
              inChannel: false,
              seq: 11n,
              mentionUserIds: ["me"],
            }),
          }),
        },
        { type: "event", event: changed(3, "them", 12) },
      ],
      outside,
    );
    expect(named.log.rows.get(root)?.thread).toMatchObject({
      participating: true,
      unreadCount: 1,
    });
    expect(named.namedIn).toEqual({});
  });

  it("counts a thread the reader is not in only in a one-to-one conversation", () => {
    const countIn = (people?: string[]) => {
      const dm =
        people &&
        create(DirectMessageSchema, {
          participants: people.map((personId) => ({ id: personId })),
        });
      const state = run([
        opened(0, {
          header: header({ dm }),
          rows: rows(0, 10).map((row) =>
            row.id === root
              ? {
                  ...row,
                  thread: create(ThreadSummarySchema, { replyCount: 2 }),
                }
              : row,
          ),
        }),
        { type: "event", event: changed(3, "them", 11) },
      ]);
      return state.log.rows.get(root)?.thread?.unreadCount;
    };
    expect(countIn(["me", "them"])).toBe(1);
    expect(countIn(["me", "them", "dee"]), "a group").toBe(0);
    expect(countIn(), "a space channel").toBe(0);
  });

  it("keeps the server's at-you through a reply and clears it on a read", () => {
    const red = run([
      opened(0, {
        rows: rows(0, 10).map((row) =>
          row.id === root
            ? {
                ...row,
                thread: create(ThreadSummarySchema, {
                  replyCount: 2,
                  participating: true,
                  unreadCount: 1,
                  atYou: true,
                }),
              }
            : row,
        ),
      }),
    ]);
    const more = screenReducer(red, {
      type: "event",
      event: changed(3, "them", 11),
    });
    expect(more.log.rows.get(root)?.thread).toMatchObject({
      unreadCount: 2,
      atYou: true,
    });
    const read = screenReducer(more, {
      type: "threadRead",
      rootId: root,
      lastReadMessageId: "r3",
      whole: true,
    });
    expect(read.log.rows.get(root)?.thread).toMatchObject({
      unreadCount: 0,
      atYou: false,
    });
  });

  it("counts nothing while muted, here or on another device, and stays muted through a reply of the reader's", () => {
    const muted = screenReducer(ready, {
      type: "threadMuted",
      rootId: root,
      muted: true,
    });
    expect(muted.log.rows.get(root)?.thread).toMatchObject({
      muted: true,
      unreadCount: 0,
    });
    const quiet = run(
      [
        { type: "event", event: changed(3, "them", 11) },
        { type: "event", event: changed(4, "me", 12) },
      ],
      muted,
    );
    expect(quiet.log.rows.get(root)?.thread).toMatchObject({
      replyCount: 4,
      muted: true,
      unreadCount: 0,
    });
    const elsewhere = (muted: boolean, channelId = CHANNEL) =>
      event({
        case: "threadMuted",
        value: { channelId, rootMessageId: root, muted },
      });
    const unmuted = screenReducer(quiet, {
      type: "event",
      event: elsewhere(false),
    });
    expect(unmuted.log.rows.get(root)?.thread?.muted).toBe(false);
    const counted = screenReducer(unmuted, {
      type: "event",
      event: changed(5, "them", 13),
    });
    expect(counted.log.rows.get(root)?.thread?.unreadCount).toBe(1);
    expect(
      screenReducer(ready, { type: "event", event: elsewhere(true, "c2") }),
    ).toBe(ready);
    expect(
      screenReducer(ready, {
        type: "event",
        event: elsewhere(true),
      }).log.rows.get(root)?.thread,
    ).toMatchObject({ muted: true, unreadCount: 0 });
  });

  it("takes the reader's half from a page asked for again", () => {
    const read = screenReducer(ready, {
      type: "threadRead",
      rootId: root,
      lastReadMessageId: "r2",
      whole: false,
    });
    const again = screenReducer(read, {
      type: "refreshed",
      res: page(withSummary, { channelSeq: 10 }),
    });
    expect(again.log.rows.get(root)?.thread?.unreadCount).toBe(1);
  });
});
