import { timestampDate } from "@bufbuild/protobuf/wkt";
import { ChannelPostPolicy } from "../gen/stoop/chat/v1/channel_pb";
import type {
  EventChanged,
  EventPlace,
  Message,
  MessageAuthor,
  PollWinner,
} from "../gen/stoop/chat/v1/message_pb";
import { sameDay, slotPhrase } from "./dates";
import { tokensAsText } from "./mentions";

// The wording of a system message (docs/architecture/messaging.md →
// System messages): a row that records something that happened in its
// channel. The server sends the event and every word of the row is built
// here, as parts each client draws its own way, so web and mobile say
// the same thing. (A poll, a reminder and an event are the kinds that
// carry words someone wrote, and the server words the one-line previews
// of each.) A poll itself is drawn as a card (core/polls.ts), not as a
// line; its closing row is a line. An event's card is drawn as a card
// and its start and change rows at a reminder's size (core/eventLines);
// their lines here are for where a row is shown in brief, and for a
// client with no drawing of its own.

// The glyph in the avatar column, by name: each client maps it to its own
// icon.
export type SystemGlyph =
  | "person-plus"
  | "arrow-in"
  | "arrow-out"
  | "pencil"
  | "text-lines"
  | "pin"
  | "megaphone"
  | "poll"
  | "bell"
  | "calendar"
  | "update";

export type SystemPart =
  | { kind: "text"; text: string }
  // Someone named in the row, as the row was sent: each client passes
  // them through its live-name overlay, as it does an author.
  | { kind: "person"; person: MessageAuthor }
  // The people a long list leaves out, as "3 others": the control that
  // unfolds the list (systemLine with unfolded) to name them all.
  | { kind: "others"; label: string; people: MessageAuthor[] }
  // A channel's name with its #; current is the name it has now (the new
  // one in a rename), drawn in full ink.
  | { kind: "channel"; name: string; current: boolean }
  // Words the row stresses, in full ink: a closed poll's winners, a
  // reminder's text.
  | { kind: "emphasis"; text: string }
  // The message a row is about, in the server's excerpt ("" when the
  // message has no words to excerpt, or the row words it itself), and
  // the way to it; label names it for a screen reader's View.
  | { kind: "excerpt"; messageId: string; text: string; label?: string };

export type SystemLine = {
  glyph: SystemGlyph;
  parts: SystemPart[];
  // Set only on a line with a list long enough to fold: "folded" while
  // it counts the rest as others, "unfolded" while it names everyone
  // (and the client offers to fold it again).
  fold?: "folded" | "unfolded";
};

// A kind this client does not know, on a row that is not quiet.
const UNKNOWN: SystemLine = {
  glyph: "update",
  parts: [{ kind: "text", text: "Update Stoop to see this message." }],
};

// Above this many people, a list names the first two and counts the rest.
const NAMED = 3;

// A system message: a row whose event is set, whatever its case.
export function isSystemRow(message: Message): boolean {
  return message.event !== undefined;
}

// A row that shows nothing, so the lists leave it out before grouping: a
// quiet row of a kind this client does not know, and a pin row whose
// message is gone (the server removes the row with it, so this is one
// from before that, or one the retention sweep left). (Not isShown in
// the channel log, whose range edges and cap count every row.)
export function isHiddenSystemRow(message: Message): boolean {
  const event = message.event;
  if (!event) return false;
  if (event.kind.case === "pin") return !referenceLive(message);
  return event.kind.case === undefined && message.quiet;
}

// The message a row is about is still there: the server sends its author
// with it, and only an id (or nothing) once it is gone. Not the excerpt,
// which a live message can lack (an empty code block).
export function referenceLive(message: Message): boolean {
  return !!message.reference?.messageId && !!message.reference.author;
}

// The rows a list draws: every row but the hidden system rows. The same
// array back when none is hidden.
export function withoutHiddenSystemRows(messages: Message[]): Message[] {
  return messages.some(isHiddenSystemRow)
    ? messages.filter((message) => !isHiddenSystemRow(message))
    : messages;
}

// What a system message says; null for a hidden row, and for a row that
// is not a system message. A long list of people is folded to "A, B and
// N others" unless unfolded, which names them all. now is the clock a
// closed time poll's winning time is worded by (the year shown when it is
// not now's).
export function systemLine(
  message: Message,
  unfolded = false,
  now: Date = new Date(),
): SystemLine | null {
  const event = message.event;
  if (!event) return null;
  const actor = person(message.author);
  const kind = event.kind;
  switch (kind.case) {
    case "membersAdded": {
      const members = kind.value.members;
      if (members.length === 1 && members[0].id === message.author?.id)
        return { glyph: "arrow-in", parts: [actor, text(" joined")] };
      return {
        glyph: "person-plus",
        parts: [actor, text(" added "), ...peopleList(members, unfolded)],
        ...(members.length > NAMED && {
          fold: unfolded ? "unfolded" : "folded",
        }),
      };
    }
    case "memberLeft":
      return { glyph: "arrow-out", parts: [actor, text(" left")] };
    // The space's greeting for someone who joined through an invite: the
    // row is theirs.
    case "memberWelcomed":
      return {
        glyph: "arrow-in",
        parts: [text("Welcome, "), actor, text("!")],
      };
    case "channelRenamed":
      return {
        glyph: "pencil",
        parts: [
          actor,
          text(" renamed the channel from "),
          { kind: "channel", name: kind.value.oldName, current: false },
          text(" to "),
          { kind: "channel", name: kind.value.newName, current: true },
        ],
      };
    case "topicChanged":
      return kind.value.topic === ""
        ? { glyph: "text-lines", parts: [actor, text(" cleared the topic")] }
        : {
            glyph: "text-lines",
            parts: [actor, text(` set the topic: ${kind.value.topic}`)],
          };
    case "pin": {
      const reference = message.reference;
      if (!reference || !referenceLive(message)) return null;
      return {
        glyph: "pin",
        parts: [
          actor,
          text(reference.preview ? " pinned a message: " : " pinned a message"),
          {
            kind: "excerpt",
            messageId: reference.messageId,
            text: reference.preview,
          },
        ],
      };
    }
    case "postPolicyChanged":
      return {
        glyph: "megaphone",
        parts: [
          actor,
          text(
            kind.value.postPolicy === ChannelPostPolicy.ADMINS
              ? " made this an announcement channel"
              : " opened this channel to everyone's messages again",
          ),
        ],
      };
    // A poll is drawn as a card (core/polls.ts pollOf), never as this
    // line; a client that has no card yet says what it is.
    case "poll":
      return {
        glyph: "poll",
        parts: [actor, text(` posted a poll: ${kind.value.question}`)],
      };
    case "pollClosed":
      return {
        glyph: "poll",
        parts: [
          actor,
          text(` closed the poll: ${sentence(kind.value.question)} `),
          ...outcome(kind.value.winners, now),
          // Its wording is the row's own snapshot; the reference is only
          // the way back to the poll, while there is one.
          ...(message.reference && referenceLive(message)
            ? [
                {
                  kind: "excerpt" as const,
                  messageId: message.reference.messageId,
                  text: "",
                  label: "View poll",
                },
              ]
            : []),
        ],
      };
    // The text is the row's content, plain text shown as it was typed,
    // each mention as its @handle or #name.
    case "reminder":
      return {
        glyph: "bell",
        parts: [
          text("Reminder from "),
          actor,
          text(": "),
          { kind: "emphasis", text: tokensAsText(message.content) },
        ],
      };
    // An event's card, as a client with no card for it says it. The
    // title is plain text shown as it was typed.
    case "scheduledEvent":
      return {
        glyph: "calendar",
        parts: [
          actor,
          text(" posted an event: "),
          eventTitle(kind.value.title),
        ],
      };
    // The row is its creator's, but the event is what started.
    case "eventStarted":
      return {
        glyph: "calendar",
        parts: [
          eventTitle(kind.value.title),
          text(` is starting${placeWords(kind.value.place, " at ")}`),
          ...viewEvent(message),
        ],
      };
    case "eventChanged":
      return {
        glyph: "calendar",
        parts: [actor, ...eventChange(kind.value, now), ...viewEvent(message)],
      };
    case undefined:
      return message.quiet ? null : UNKNOWN;
    default:
      return unknownCase(kind);
  }
}

// The line as plain words: names as they are given (a caller wanting the
// live names maps the parts first), a deleted account marked. For a
// screen reader's label, and wherever a row is drawn as text alone.
export function systemText(parts: SystemPart[]): string {
  return parts.map(partText).join("");
}

function partText(part: SystemPart): string {
  switch (part.kind) {
    case "text":
    case "emphasis":
    case "excerpt":
      return part.text;
    case "person":
      return personLabel(part.person);
    case "others":
      return part.label;
    case "channel":
      return `#${part.name}`;
  }
}

// A person as a sentence names them.
export function personLabel(person: MessageAuthor): string {
  const name = person.displayName || person.username || "Someone";
  return person.deleted ? `${name} (deleted)` : name;
}

function text(words: string): SystemPart {
  return { kind: "text", text: words };
}

function person(author: MessageAuthor | undefined): SystemPart {
  return author
    ? { kind: "person", person: author }
    : { kind: "text", text: "Someone" };
}

// "A", "A and B", "A, B and C", "A, B and 3 others"; unfolded, every
// name: "A, B, C, D and E".
function peopleList(people: MessageAuthor[], unfolded: boolean): SystemPart[] {
  if (people.length === 0) return [text("no one")];
  const named =
    people.length > NAMED && !unfolded ? people.slice(0, 2) : people;
  const parts: SystemPart[] = [];
  named.forEach((member, index) => {
    if (index > 0)
      parts.push(
        text(
          index === named.length - 1 && named.length === people.length
            ? " and "
            : ", ",
        ),
      );
    parts.push(person(member));
  });
  const rest = people.slice(named.length);
  if (rest.length > 0) {
    parts.push(text(" and "));
    parts.push({
      kind: "others",
      label: `${rest.length} others`,
      people: rest,
    });
  }
  return parts;
}

// A question as the start of a sentence that goes on: a full stop added
// when it ends without one of its own.
function sentence(question: string): string {
  return /[.?!…:]$/.test(question) ? question : `${question}.`;
}

// A closed poll's outcome: "Winner: A, 3 votes", "Tied: A and B, 3 votes
// each", or "Nobody voted". A time poll's winner is its time in the
// reader's zone, worded with no comma of its own ("Thu 26 Nov at 7:00
// PM") so the joining still reads.
function outcome(winners: PollWinner[], now: Date): SystemPart[] {
  if (winners.length === 0) return [text("Nobody voted")];
  const votes = winners[0].votes === 1 ? "1 vote" : `${winners[0].votes} votes`;
  const parts: SystemPart[] = [
    text(winners.length === 1 ? "Winner: " : "Tied: "),
  ];
  winners.forEach((winner, index) => {
    if (index > 0)
      parts.push(text(index === winners.length - 1 ? " and " : ", "));
    const at = winner.at ? timestampDate(winner.at) : null;
    parts.push({
      kind: "emphasis",
      text: at ? slotPhrase(at, now) : winner.text,
    });
  });
  parts.push(text(winners.length === 1 ? `, ${votes}` : `, ${votes} each`));
  return parts;
}

// An event's title in full ink; "An event" for a row that carries none.
function eventTitle(title: string): SystemPart {
  return { kind: "emphasis", text: title || "An event" };
}

// A place an event's line can name in words: an address or a link, after
// lead. "" for a voice room, which the line has only the id of, and for
// no place.
function placeWords(place: EventPlace | undefined, lead: string): string {
  const kind = place?.kind;
  return kind?.case === "address" || kind?.case === "link"
    ? `${lead}${kind.value}`
    : "";
}

// What a change row says after its author: a cancel, a new time, a new
// place, or both of those in one line. The row does not say whether the
// start or the end changed, so the line gives the new time whole, in the
// reader's zone.
function eventChange(change: EventChanged, now: Date): SystemPart[] {
  const title = eventTitle(change.title);
  if (change.cancelled) return [text(" cancelled "), title];
  const retimed =
    change.timeChanged && change.startsAt
      ? [
          text(" changed the time of "),
          title,
          text(": "),
          {
            kind: "emphasis" as const,
            text: eventTime(
              timestampDate(change.startsAt),
              change.endsAt ? timestampDate(change.endsAt) : null,
              now,
            ),
          },
        ]
      : null;
  if (retimed && change.placeChanged)
    return [...retimed, text(" and changed where it is")];
  if (retimed) return retimed;
  if (change.placeChanged)
    return [
      text(" changed where "),
      title,
      text(` is${placeWords(change.place, ": ")}`),
    ];
  return [text(" changed "), title];
}

// An event's time as a change row gives it: "Sat Dec 12 at 8:00 PM to
// 10:00 PM", the end with its day when that is another day, and "no end
// time" said outright, so taking the end away reads as a change.
export function eventTime(start: Date, end: Date | null, now: Date): string {
  const from = slotPhrase(start, now);
  if (!end) return `${from}, no end time`;
  const until = sameDay(start, end)
    ? new Intl.DateTimeFormat([], {
        hour: "numeric",
        minute: "2-digit",
      }).format(end)
    : slotPhrase(end, now);
  return `${from} to ${until}`;
}

// The way from a row about an event back to its card, while there is one.
function viewEvent(message: Message): SystemPart[] {
  return message.reference && referenceLive(message)
    ? [
        {
          kind: "excerpt",
          messageId: message.reference.messageId,
          text: "",
          label: "View event",
        },
      ]
    : [];
}

// A case the generated type has and this file does not: the compiler
// refuses it, and at run time a newer client reads it as unknown.
function unknownCase(kind: never): SystemLine {
  void kind;
  return UNKNOWN;
}
