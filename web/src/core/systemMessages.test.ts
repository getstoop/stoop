import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { type Timestamp, timestampFromDate } from "@bufbuild/protobuf/wkt";
import { describe, expect, it } from "vitest";
import { ChannelPostPolicy } from "../gen/stoop/chat/v1/channel_pb";
import {
  type EventChangedSchema,
  type Message,
  type MessageAuthor,
  MessageAuthorSchema,
  MessageSchema,
  SystemEventSchema,
} from "../gen/stoop/chat/v1/message_pb";
import { slotPhrase } from "./dates";
import {
  isHiddenSystemRow,
  isSystemRow,
  systemLine,
  systemText,
  withoutHiddenSystemRows,
} from "./systemMessages";

const person = (id: string, displayName: string, deleted = false) =>
  create(MessageAuthorSchema, { id, username: id, displayName, deleted });

const maya = person("maya", "Maya Okafor");
const people = [
  person("jun", "Jun Watanabe"),
  person("priya", "Priya Nair"),
  person("tomas", "Tomas Lind"),
  person("elif", "Elif Demir"),
  person("sam", "Sam Reyes"),
];

const row = (
  kind: MessageInitShape<typeof SystemEventSchema>["kind"],
  extra: MessageInitShape<typeof MessageSchema> = {},
): Message => {
  const made = create(MessageSchema, { id: "m1", quiet: true, ...extra });
  made.author ??= maya;
  made.event = create(SystemEventSchema, { kind });
  return made;
};

const said = (message: Message) => {
  const line = systemLine(message);
  return line && { glyph: line.glyph, text: systemText(line.parts) };
};

const added = (members: MessageAuthor[]) =>
  row({ case: "membersAdded", value: { members } });

describe("systemLine", () => {
  it("names who was added: one, two, three, then two and a count", () => {
    expect(said(added(people.slice(0, 1)))).toEqual({
      glyph: "person-plus",
      text: "Maya Okafor added Jun Watanabe",
    });
    expect(said(added(people.slice(0, 2)))?.text).toBe(
      "Maya Okafor added Jun Watanabe and Priya Nair",
    );
    expect(said(added(people.slice(0, 3)))?.text).toBe(
      "Maya Okafor added Jun Watanabe, Priya Nair and Tomas Lind",
    );
    expect(said(added(people))?.text).toBe(
      "Maya Okafor added Jun Watanabe, Priya Nair and 3 others",
    );
  });

  it("keeps the people a long list leaves out, for the unfold", () => {
    const line = systemLine(added(people));
    const others = line?.parts.find((part) => part.kind === "others");
    expect(others).toEqual({
      kind: "others",
      label: "3 others",
      people: people.slice(2),
    });
    const named = line?.parts.filter((part) => part.kind === "person");
    expect(
      named?.map((part) => part.kind === "person" && part.person.id),
    ).toEqual(["maya", "jun", "priya"]);
  });

  it("unfolds a long list to every name, and says which way it is", () => {
    const unfolded = systemLine(added(people), true);
    expect(unfolded && systemText(unfolded.parts)).toBe(
      "Maya Okafor added Jun Watanabe, Priya Nair, Tomas Lind, Elif Demir and Sam Reyes",
    );
    expect(unfolded?.parts.some((part) => part.kind === "others")).toBe(false);
    expect(unfolded?.fold).toBe("unfolded");
    expect(systemLine(added(people))?.fold).toBe("folded");
    expect(systemLine(added(people.slice(0, 4)))?.fold).toBe("folded");
  });

  it("has nothing to fold in a list of three or fewer", () => {
    for (const count of [1, 2, 3]) {
      const folded = systemLine(added(people.slice(0, count)));
      const unfolded = systemLine(added(people.slice(0, count)), true);
      expect(folded?.fold).toBeUndefined();
      expect(unfolded).toEqual(folded);
    }
    expect(systemLine(added([maya]), true)?.fold).toBeUndefined();
    expect(
      systemLine(row({ case: "memberLeft", value: {} }), true)?.fold,
    ).toBeUndefined();
  });

  it("says joined when the only person added is the author", () => {
    expect(said(added([maya]))).toEqual({
      glyph: "arrow-in",
      text: "Maya Okafor joined",
    });
  });

  it("says left", () => {
    expect(said(row({ case: "memberLeft", value: {} }))).toEqual({
      glyph: "arrow-out",
      text: "Maya Okafor left",
    });
  });

  it("welcomes a new member by name, the name a person part", () => {
    const message = row({ case: "memberWelcomed", value: {} });
    expect(said(message)).toEqual({
      glyph: "arrow-in",
      text: "Welcome, Maya Okafor!",
    });
    expect(systemLine(message)?.parts).toEqual([
      { kind: "text", text: "Welcome, " },
      { kind: "person", person: message.author },
      { kind: "text", text: "!" },
    ]);
    expect(systemLine(message, true)?.fold).toBeUndefined();
  });

  it("says a rename, the new name the current one", () => {
    const message = row({
      case: "channelRenamed",
      value: { oldName: "games", newName: "game-night" },
    });
    expect(said(message)).toEqual({
      glyph: "pencil",
      text: "Maya Okafor renamed the channel from #games to #game-night",
    });
    const channels = systemLine(message)?.parts.filter(
      (part) => part.kind === "channel",
    );
    expect(channels).toEqual([
      { kind: "channel", name: "games", current: false },
      { kind: "channel", name: "game-night", current: true },
    ]);
  });

  it("says a topic set, and one cleared", () => {
    expect(
      said(
        row({
          case: "topicChanged",
          value: { topic: "Friday nights, mostly co-op" },
        }),
      ),
    ).toEqual({
      glyph: "text-lines",
      text: "Maya Okafor set the topic: Friday nights, mostly co-op",
    });
    expect(said(row({ case: "topicChanged", value: { topic: "" } }))).toEqual({
      glyph: "text-lines",
      text: "Maya Okafor cleared the topic",
    });
  });

  it("says a pin with its excerpt, and nothing once its message is gone", () => {
    const pin = { case: "pin", value: {} } as const;
    const kept = row(pin, {
      reference: {
        messageId: "m0",
        author: people[0],
        preview: "House rules: mute…",
      },
    });
    expect(said(kept)).toEqual({
      glyph: "pin",
      text: "Maya Okafor pinned a message: House rules: mute…",
    });
    expect(systemLine(kept)?.parts.at(-1)).toEqual({
      kind: "excerpt",
      messageId: "m0",
      text: "House rules: mute…",
    });
    // Its message deleted (a row from before the server removed them):
    // the id alone. Swept by retention: no reference at all.
    expect(systemLine(row(pin, { reference: { messageId: "m0" } }))).toBeNull();
    expect(systemLine(row(pin))).toBeNull();
  });

  it("says a pin of a live message with no excerpt, and still goes to it", () => {
    // An empty code block excerpts to nothing; the author says it is there.
    const blank = row(
      { case: "pin", value: {} },
      { reference: { messageId: "m0", author: people[0], preview: "" } },
    );
    expect(said(blank)).toEqual({
      glyph: "pin",
      text: "Maya Okafor pinned a message",
    });
    expect(systemLine(blank)?.parts.at(-1)).toEqual({
      kind: "excerpt",
      messageId: "m0",
      text: "",
    });
    expect(isHiddenSystemRow(blank)).toBe(false);
  });

  it("says the announcement switch both ways", () => {
    const policy = (postPolicy: ChannelPostPolicy) =>
      said(row({ case: "postPolicyChanged", value: { postPolicy } }));
    expect(policy(ChannelPostPolicy.ADMINS)).toEqual({
      glyph: "megaphone",
      text: "Maya Okafor made this an announcement channel",
    });
    expect(policy(ChannelPostPolicy.EVERYONE)?.text).toBe(
      "Maya Okafor opened this channel to everyone's messages again",
    );
  });

  it("marks a deleted account by its name", () => {
    const gone = person("noor", "Noor Haddad", true);
    expect(
      said(row({ case: "memberLeft", value: {} }, { author: gone }))?.text,
    ).toBe("Noor Haddad (deleted) left");
  });

  it("hides an unknown kind when quiet, and asks for an update otherwise", () => {
    const unknown = { case: undefined } as const;
    expect(systemLine(row(unknown))).toBeNull();
    expect(said(row(unknown, { quiet: false }))).toEqual({
      glyph: "update",
      text: "Update Stoop to see this message.",
    });
  });

  it("has nothing to say for a message someone wrote", () => {
    expect(systemLine(create(MessageSchema, { content: "hi" }))).toBeNull();
  });

  const closedRow = (
    winners: { text: string; votes: number; at?: Timestamp }[],
    extra: MessageInitShape<typeof MessageSchema> = {},
  ) =>
    row(
      {
        case: "pollClosed",
        value: {
          question: "What are we playing on Friday?",
          winners,
          voterCount: 6,
        },
      },
      {
        quiet: false,
        content: "What are we playing on Friday?",
        // The server's excerpt of the poll, which the line does not use.
        reference: {
          messageId: "p1",
          author: people[0],
          preview: "Poll: What are we playing on Friday?",
        },
        ...extra,
      } as MessageInitShape<typeof MessageSchema>,
    );

  it("says a closed poll's winner, and goes to the poll", () => {
    const closed = closedRow([{ text: "The co-op campaign", votes: 3 }]);
    expect(said(closed)).toEqual({
      glyph: "poll",
      text: "Maya Okafor closed the poll: What are we playing on Friday? Winner: The co-op campaign, 3 votes",
    });
    const parts = systemLine(closed)?.parts;
    expect(parts?.filter((part) => part.kind === "emphasis")).toEqual([
      { kind: "emphasis", text: "The co-op campaign" },
    ]);
    expect(parts?.at(-1)).toEqual({
      kind: "excerpt",
      messageId: "p1",
      text: "",
      label: "View poll",
    });
  });

  it("words a time poll's winners by their time, with no comma", () => {
    const now = new Date(2026, 10, 26, 15, 0);
    const thursday = new Date(2026, 11, 3, 19, 0);
    const friday = new Date(2026, 11, 4, 20, 0);
    const timed = (winners: { at: Date; votes: number }[]) => {
      const line = systemLine(
        closedRow(
          winners.map(({ at, votes }) => ({
            text: "",
            votes,
            at: timestampFromDate(at),
          })),
        ),
        false,
        now,
      );
      return line && systemText(line.parts);
    };
    expect(timed([{ at: thursday, votes: 4 }])).toBe(
      `Maya Okafor closed the poll: What are we playing on Friday? Winner: ${slotPhrase(thursday, now)}, 4 votes`,
    );
    expect(
      timed([
        { at: thursday, votes: 4 },
        { at: friday, votes: 4 },
      ]),
    ).toBe(
      `Maya Okafor closed the poll: What are we playing on Friday? Tied: ${slotPhrase(thursday, now)} and ${slotPhrase(friday, now)}, 4 votes each`,
    );
    expect(slotPhrase(thursday, now)).not.toContain(",");
  });

  it("says a tie, naming every tied option", () => {
    expect(
      said(
        closedRow([
          { text: "Pizza", votes: 3 },
          { text: "Dumplings", votes: 3 },
        ]),
      )?.text,
    ).toBe(
      "Maya Okafor closed the poll: What are we playing on Friday? Tied: Pizza and Dumplings, 3 votes each",
    );
    expect(
      said(
        closedRow([
          { text: "A", votes: 1 },
          { text: "B", votes: 1 },
          { text: "C", votes: 1 },
        ]),
      )?.text,
    ).toBe(
      "Maya Okafor closed the poll: What are we playing on Friday? Tied: A, B and C, 1 vote each",
    );
  });

  it("says nobody voted, and one vote in the singular", () => {
    expect(said(closedRow([]))?.text).toBe(
      "Maya Okafor closed the poll: What are we playing on Friday? Nobody voted",
    );
    expect(said(closedRow([{ text: "Pizza", votes: 1 }]))?.text).toBe(
      "Maya Okafor closed the poll: What are we playing on Friday? Winner: Pizza, 1 vote",
    );
  });

  it("ends a question with no stop of its own with one", () => {
    const closed = row(
      {
        case: "pollClosed",
        value: { question: "Pizza or tacos", winners: [] },
      },
      { quiet: false },
    );
    expect(said(closed)?.text).toBe(
      "Maya Okafor closed the poll: Pizza or tacos. Nobody voted",
    );
  });

  it("keeps a closing row whose poll is gone, with no way to it", () => {
    // Swept by retention: no reference. Deleted: the id alone.
    for (const reference of [undefined, { messageId: "p1" }]) {
      const closed = closedRow([], { reference });
      expect(said(closed)?.text).toBe(
        "Maya Okafor closed the poll: What are we playing on Friday? Nobody voted",
      );
      expect(
        systemLine(closed)?.parts.some((part) => part.kind === "excerpt"),
      ).toBe(false);
      expect(isHiddenSystemRow(closed)).toBe(false);
    }
  });

  it("says what a poll is for a client with no card, which is not hidden", () => {
    const poll = row(
      { case: "poll", value: { question: "Friday?" } },
      { quiet: false, content: "Friday?" },
    );
    expect(said(poll)).toEqual({
      glyph: "poll",
      text: "Maya Okafor posted a poll: Friday?",
    });
    expect(isSystemRow(poll)).toBe(true);
    expect(isHiddenSystemRow(poll)).toBe(false);
  });

  it("says who a reminder is from and its text, exactly as typed", () => {
    const reminder = row(
      { case: "reminder", value: {} },
      { quiet: false, content: "Order the *pizza* before seven" },
    );
    expect(said(reminder)).toEqual({
      glyph: "bell",
      text: "Reminder from Maya Okafor: Order the *pizza* before seven",
    });
    expect(systemLine(reminder)?.parts).toEqual([
      { kind: "text", text: "Reminder from " },
      { kind: "person", person: maya },
      { kind: "text", text: ": " },
      { kind: "emphasis", text: "Order the *pizza* before seven" },
    ]);
    expect(isHiddenSystemRow(reminder)).toBe(false);
  });

  it("says a reminder's mentions as their handles", () => {
    const reminder = row(
      { case: "reminder", value: {} },
      {
        quiet: false,
        content:
          "Call <@u:11111111-1111-4111-8111-111111111111:sam> in <#22222222-2222-4222-8222-222222222222:general>",
      },
    );
    expect(said(reminder)?.text).toBe(
      "Reminder from Maya Okafor: Call @sam in #general",
    );
  });

  // Until a client draws an event's card, the card is a line.
  it("says an event's card as a line, its title as typed", () => {
    const card = row(
      { case: "scheduledEvent", value: { title: "Movie *night*" } },
      { quiet: false, content: "Movie *night*" },
    );
    expect(said(card)).toEqual({
      glyph: "calendar",
      text: "Maya Okafor posted an event: Movie *night*",
    });
    expect(isHiddenSystemRow(card)).toBe(false);
  });

  it("says an event is starting, with a place it can word", () => {
    const starting = (place?: { case: string; value: string }) =>
      said(
        row(
          {
            case: "eventStarted",
            // biome-ignore lint/suspicious/noExplicitAny: each kind of place
            value: { title: "Movie night", place: { kind: place as any } },
          },
          { quiet: false },
        ),
      );
    expect(starting()).toEqual({
      glyph: "calendar",
      text: "Movie night is starting",
    });
    expect(starting({ case: "address", value: "12 Porch Lane" })?.text).toBe(
      "Movie night is starting at 12 Porch Lane",
    );
    expect(
      starting({ case: "link", value: "https://example.com/watch" })?.text,
    ).toBe("Movie night is starting at https://example.com/watch");
    // A room is only an id here: the line names none.
    expect(starting({ case: "voiceChannelId", value: "c1" })?.text).toBe(
      "Movie night is starting",
    );
  });

  it("says what changed about an event: a cancel, a time, a place, or both", () => {
    const now = new Date(2026, 10, 20, 12, 0);
    const saturday = new Date(2026, 11, 12, 20, 0);
    const changed = (
      value: MessageInitShape<typeof EventChangedSchema>,
      extra: MessageInitShape<typeof MessageSchema> = {},
    ) => {
      const line = systemLine(
        row(
          { case: "eventChanged", value: { title: "Movie night", ...value } },
          { quiet: false, ...extra },
        ),
        false,
        now,
      );
      return line && { glyph: line.glyph, text: systemText(line.parts) };
    };
    expect(changed({ cancelled: true })).toEqual({
      glyph: "calendar",
      text: "Maya Okafor cancelled Movie night",
    });
    const startsAt = timestampFromDate(saturday);
    const clock = (at: Date) =>
      new Intl.DateTimeFormat([], {
        hour: "numeric",
        minute: "2-digit",
      }).format(at);
    // The row does not say which of the two times changed, so every time
    // change gives the new time whole: an end-only change shows the new
    // end, and an end taken away says there is none.
    const until = new Date(2026, 11, 12, 22, 0);
    expect(
      changed({
        timeChanged: true,
        startsAt,
        endsAt: timestampFromDate(until),
      })?.text,
    ).toBe(
      `Maya Okafor changed the time of Movie night: ${slotPhrase(saturday, now)} to ${clock(until)}`,
    );
    const sunday = new Date(2026, 11, 13, 1, 0);
    expect(
      changed({
        timeChanged: true,
        startsAt,
        endsAt: timestampFromDate(sunday),
      })?.text,
    ).toBe(
      `Maya Okafor changed the time of Movie night: ${slotPhrase(saturday, now)} to ${slotPhrase(sunday, now)}`,
    );
    expect(changed({ timeChanged: true, startsAt })?.text).toBe(
      `Maya Okafor changed the time of Movie night: ${slotPhrase(saturday, now)}, no end time`,
    );
    expect(
      changed({ timeChanged: true, placeChanged: true, startsAt })?.text,
    ).toBe(
      `Maya Okafor changed the time of Movie night: ${slotPhrase(saturday, now)}, no end time and changed where it is`,
    );
    expect(
      changed({
        placeChanged: true,
        place: { kind: { case: "address", value: "12 Porch Lane" } },
      })?.text,
    ).toBe("Maya Okafor changed where Movie night is: 12 Porch Lane");
    expect(
      changed({
        placeChanged: true,
        place: { kind: { case: "voiceChannelId", value: "c1" } },
      })?.text,
    ).toBe("Maya Okafor changed where Movie night is");
    expect(changed({})?.text).toBe("Maya Okafor changed Movie night");
  });

  it("leads from an event's line back to its card while there is one", () => {
    const reference = { messageId: "e1", author: maya, preview: "Event: x" };
    const line = systemLine(
      row(
        { case: "eventStarted", value: { title: "Movie night" } },
        { quiet: false, reference },
      ),
    );
    expect(line?.parts.at(-1)).toEqual({
      kind: "excerpt",
      messageId: "e1",
      text: "",
      label: "View event",
    });
    const gone = systemLine(
      row(
        { case: "eventChanged", value: { title: "Movie night" } },
        { quiet: false, reference: { messageId: "e1" } },
      ),
    );
    expect(gone?.parts.some((part) => part.kind === "excerpt")).toBe(false);
  });

  // A kind added to the wire must get its wording here.
  it("has wording for every kind the wire has", () => {
    const cases = SystemEventSchema.fields.map((field) => field.localName);
    expect(cases.length).toBeGreaterThanOrEqual(12);
    for (const kindCase of cases) {
      const event = create(SystemEventSchema);
      // biome-ignore lint/suspicious/noExplicitAny: each case's empty message
      (event.kind as any) = {
        case: kindCase,
        value: create(
          // biome-ignore lint/style/noNonNullAssertion: every case is a message
          SystemEventSchema.fields.find(
            (field) => field.localName === kindCase,
          )!.message!,
        ),
      };
      // A row about a message carries its excerpt.
      const reference = {
        messageId: "m0",
        author: people[0],
        preview: "House rules",
      };
      const line = systemLine(
        create(MessageSchema, { author: maya, quiet: true, event, reference }),
      );
      expect(line, kindCase).not.toBeNull();
      expect(line?.glyph, kindCase).not.toBe("update");
    }
  });
});

describe("hidden system rows", () => {
  const unknownQuiet = row({ case: undefined }, { id: "m2" });
  const unknownLoud = row({ case: undefined }, { id: "m3", quiet: false });
  const known = row({ case: "memberLeft", value: {} }, { id: "m4" });
  const written = create(MessageSchema, { id: "m5", content: "hi" });
  const pin = { case: "pin", value: {} } as const;
  const pinKept = row(pin, {
    id: "m6",
    reference: { messageId: "m5", author: maya, preview: "hi" },
  });
  const pinOfDeleted = row(pin, { id: "m7", reference: { messageId: "m5" } });
  const pinOfSwept = row(pin, { id: "m8" });

  it("is an unknown kind that is quiet, or a pin whose message is gone", () => {
    expect(isHiddenSystemRow(unknownQuiet)).toBe(true);
    expect(isHiddenSystemRow(unknownLoud)).toBe(false);
    expect(isHiddenSystemRow(known)).toBe(false);
    expect(isHiddenSystemRow(written)).toBe(false);
    expect(isHiddenSystemRow(pinKept)).toBe(false);
    expect(isHiddenSystemRow(pinOfDeleted)).toBe(true);
    expect(isHiddenSystemRow(pinOfSwept)).toBe(true);
    expect(isSystemRow(known)).toBe(true);
    expect(isSystemRow(written)).toBe(false);
  });

  it("is left out of a list, which is the same array when none is", () => {
    const rows = [
      written,
      unknownQuiet,
      known,
      pinKept,
      pinOfDeleted,
      unknownLoud,
      pinOfSwept,
    ];
    expect(withoutHiddenSystemRows(rows).map((message) => message.id)).toEqual([
      "m5",
      "m4",
      "m6",
      "m3",
    ]);
    const none = [written, known];
    expect(withoutHiddenSystemRows(none)).toBe(none);
  });
});
