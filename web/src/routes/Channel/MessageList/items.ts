import { timestampDate } from "@bufbuild/protobuf/wkt";
import { type BlockedIds, blockView } from "../../../core/blocks";
import { dayLabel } from "../../../core/dates";
import { isEventLine } from "../../../core/eventLines";
import { continues, startsDay } from "../../../core/grouping";
import { pollOf } from "../../../core/polls";
import { isReminderRow } from "../../../core/reminders";
import { isEventCard } from "../../../core/scheduledEvents";
import { isSystemRow } from "../../../core/systemMessages";
import type { Message } from "../../../gen/stoop/chat/v1/message_pb";

// The rows of a timeline, oldest first, each one an item the virtualiser
// positions and measures on its own: the head (the window's older edge —
// skeleton rows, the beginning marker, or a thread's root), a day line above
// the first message of each day, the "New messages" line above the first
// unread one, every message (a poll, an event's card and its lines, a
// delivered reminder and any other system message are items of their own
// kinds),
// and the foot (the newer edge). A divider is a row beside the
// messages, never a wrapper round one: from a divider, the message it
// introduces is the next sibling. The mobile app's channel
// draws core/grouping's groupedRows; this is the web's form, with a
// thread's rules (no day lines, the root above the oldest reply).
// A message, poll, event or delivered reminder by someone the reader blocked is
// a "blocked" item, a placeholder, until the reader opens it; opened, it
// is its own kind again with `blocked` set (core/blocks.ts).

export type ListItem =
  // countOnLine: the "New messages" line right below carries the thread's
  // reply count, so the head draws none.
  | { kind: "head"; key: "head"; rootId?: string; countOnLine: boolean }
  | { kind: "foot"; key: "foot" }
  | { kind: "day"; key: string; label: string }
  // startsDay: it stands in for the divider above it, a day's or a thread's
  // reply count, and is spaced as that one is.
  | { kind: "new"; key: string; label: string; startsDay: boolean }
  | {
      kind: "message";
      key: string;
      message: Message;
      continued: boolean;
      blocked: boolean;
    }
  | { kind: "system"; key: string; message: Message }
  // A delivered reminder: a system row of its own look, never grouped.
  | { kind: "reminder"; key: string; message: Message; blocked: boolean }
  // An event's start, change or cancel line: a system row at a
  // reminder's size, never grouped.
  | { kind: "eventLine"; key: string; message: Message }
  // A poll: a card under its author's name, always heading its own group.
  | {
      kind: "poll";
      key: string;
      message: Message;
      options: number;
      blocked: boolean;
    }
  // An event: a card under its author's name, always heading its own
  // group, as a poll is.
  | {
      kind: "event";
      key: string;
      message: Message;
      blocked: boolean;
    }
  // The placeholder for a row by someone the reader blocked.
  | { kind: "blocked"; key: string; message: Message };

const NOTHING: ReadonlySet<string> = new Set();

export function listItems({
  messages,
  firstNewId,
  inThread,
  rootShownId,
  replyCount = 0,
  blocked = NOTHING,
  opened = NOTHING,
  now = new Date(),
}: {
  messages: Message[];
  // The message under the "New messages" line, if any.
  firstNewId: string | undefined;
  inThread: boolean;
  // A thread's root, when the head shows it (nothing older than the
  // window): a jump to it lands on the head.
  rootShownId?: string;
  // The replies that head counts.
  replyCount?: number;
  // The people the reader blocked, and the ids of the rows of theirs the
  // reader opened.
  blocked?: BlockedIds;
  opened?: ReadonlySet<string>;
  now?: Date;
}): ListItem[] {
  const countOnLine =
    !!rootShownId && !!firstNewId && messages[0]?.id === firstNewId;
  const items: ListItem[] = [
    { kind: "head", key: "head", rootId: rootShownId, countOnLine },
  ];
  messages.forEach((message, index) => {
    const previous = messages[index - 1];
    const day =
      !inThread && message.createdAt && startsDay(message, previous)
        ? dayLabel(timestampDate(message.createdAt), now)
        : null;
    if (message.id === firstNewId) {
      // When the unread line falls on a day boundary the two share one
      // divider, in the unread line's colour. So do the line above a
      // thread's first reply and the head's reply count.
      const above = countOnLine ? replyCountLabel(replyCount) : day;
      items.push({
        kind: "new",
        key: `new-${message.id}`,
        label: above ? `${above} · New messages` : "New messages",
        startsDay: !!above,
      });
    } else if (day) {
      items.push({ kind: "day", key: `day-${message.id}`, label: day });
    }
    const view = blockView(message, blocked, opened);
    if (view === "hidden") {
      // A key of its own: opened, the row is measured as a new one, not
      // as the placeholder grown.
      items.push({ kind: "blocked", key: `blocked-${message.id}`, message });
      return;
    }
    const shown = view === "opened";
    const poll = pollOf(message);
    items.push(
      poll
        ? {
            kind: "poll",
            key: message.id,
            message,
            options: poll.options.length,
            blocked: shown,
          }
        : isEventCard(message)
          ? { kind: "event", key: message.id, message, blocked: shown }
          : isReminderRow(message)
            ? { kind: "reminder", key: message.id, message, blocked: shown }
            : isEventLine(message)
              ? { kind: "eventLine", key: message.id, message }
              : isSystemRow(message)
                ? { kind: "system", key: message.id, message }
                : {
                    kind: "message",
                    key: message.id,
                    message,
                    // An opened row never runs on. Nor does the row after a
                    // placeholder: its author is someone else.
                    continued:
                      !shown &&
                      continues(message, previous, firstNewId, inThread),
                    blocked: shown,
                  },
    );
  });
  items.push({ kind: "foot", key: "foot" });
  return items;
}

// The divider between a thread's root and its replies.
export function replyCountLabel(count: number): string {
  if (count === 0) return "No replies yet";
  return `${count} ${count === 1 ? "reply" : "replies"}`;
}

// The index of the item a jump to messageId lands on: its row, or the head
// when it is the root shown there. -1 when the window doesn't hold it.
export function indexOfMessage(items: ListItem[], messageId: string): number {
  return items.findIndex(
    (item) =>
      ((item.kind === "message" ||
        item.kind === "system" ||
        item.kind === "reminder" ||
        item.kind === "eventLine" ||
        item.kind === "poll" ||
        item.kind === "event" ||
        item.kind === "blocked") &&
        item.message.id === messageId) ||
      (item.kind === "head" && item.rootId === messageId),
  );
}

// The index of the "New messages" line, or -1.
export function indexOfNewLine(items: ListItem[]): number {
  return items.findIndex((item) => item.kind === "new");
}

// A row's height before it is measured: close enough that the scrollbar
// and the first landing are about right, corrected as rows render. The
// head and foot vary most (skeleton rows, a marker, a hairline) and are
// measured on their first render, before any landing reads them.
export function estimateSize(item: ListItem): number {
  switch (item.kind) {
    case "head":
    case "foot":
      return 50;
    case "day":
      return 40;
    case "new":
      return 30;
    case "message":
      return item.continued ? 24 : 46;
    case "system":
    case "blocked":
      return 26;
    case "reminder":
      // The head line and one line of text.
      return 52;
    case "eventLine":
      // The head line and the event's line, a start line's Join on it.
      return 56;
    case "poll":
      // The author line, the card's question, kind and foot, and an
      // option with a line of voters each.
      return 150 + 64 * item.options;
    case "event":
      // The author line, the card's title, time, place, a line of
      // details, who is going and the answers.
      return 230;
  }
}

// The reader's own row, which the list follows to the bottom as it does
// their send: a message, a poll they asked, the closing row of a poll
// they closed, an event they made or the line about one they changed.
// Not another system row: recording my rename is not my sending, nor is
// a reminder of mine that the server delivered, nor the line the server
// posts at an event's start.
export function isOwnPost(
  message: Message | undefined,
  myUserId: string | undefined,
): boolean {
  if (!message || !myUserId || message.author?.id !== myUserId) return false;
  const kind = message.event?.kind.case;
  return (
    !message.event ||
    kind === "poll" ||
    kind === "pollClosed" ||
    kind === "scheduledEvent" ||
    kind === "eventChanged"
  );
}
