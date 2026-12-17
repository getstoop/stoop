import { timestampDate } from "@bufbuild/protobuf/wkt";
import type { Message } from "../gen/stoop/chat/v1/message_pb";
import { type BlockedIds, blockView } from "./blocks";
import { dayLabel, sameDay } from "./dates";
import { isEventLine } from "./eventLines";
import { isPollRow } from "./polls";
import { isReminderRow } from "./reminders";
import { isEventCard } from "./scheduledEvents";
import { isSystemRow } from "./systemMessages";
import { isOwnSend } from "./unreads";

// A day separator goes above the first message of each calendar day.
export const startsDay = (m: Message, prev: Message | undefined) =>
  !prev?.createdAt ||
  !m.createdAt ||
  !sameDay(timestampDate(prev.createdAt), timestampDate(m.createdAt));

// Where the "New messages" line goes: above the first message after the
// read marker as it was when the channel opened, skipping the reader's
// own posts (nothing new to them, even one a token of theirs posted; a
// reminder of theirs the server delivered is not one, isOwnSend) and
// quiet rows, which mark nothing unread. None when afterId is null.
export const firstNewMessageId = (
  messages: Message[],
  afterId: string | null,
  myUserId: string | undefined,
) =>
  afterId === null
    ? undefined
    : messages.find(
        (message) =>
          message.id > afterId &&
          !message.quiet &&
          !isOwnSend(message, myUserId),
      )?.id;

// How far apart two messages by one author may be and still run on: five
// minutes or less, by elapsed time, measured from the message before (so
// a run has no cap), either way round for rows out of clock order.
const GROUP_WINDOW_MS = 5 * 60_000;

// A message continues the previous one when it's from the same author
// within GROUP_WINDOW_MS of it on the same day, isn't a reply, and doesn't
// sit at the "New messages" line — then we skip its author/time row. Not
// after a deleted root's placeholder or a thread's summary line, and not
// for a placeholder or (in the channel) a reply also sent there, which
// draw lines of their own.
// A system message neither continues nor is continued: it has no author
// line to share.
export const continues = (
  m: Message,
  prev: Message | undefined,
  firstNewId: string | undefined,
  inThread: boolean,
) =>
  !!prev &&
  !m.event &&
  !prev.event &&
  prev.author?.id === m.author?.id &&
  !m.replyTo &&
  !m.deleted &&
  !prev.deleted &&
  !prev.thread &&
  !(m.threadRoot && !inThread) &&
  m.id !== firstNewId &&
  !!m.createdAt &&
  !!prev.createdAt &&
  !startsDay(m, prev) &&
  Math.abs(
    timestampDate(m.createdAt).getTime() -
      timestampDate(prev.createdAt).getTime(),
  ) <= GROUP_WINDOW_MS;

// A channel's rows for a list, oldest first: each message (a poll, an
// event's card and its lines, a delivered reminder and any other system
// message are rows of their own kinds, and none continues or is continued), a day line above the first of each
// day, and the "New" line above the first message after the read marker
// as it was on opening (null for no "New" line). The
// mobile app's channel screen draws these; web's list has a form of its
// own with a thread's rules (routes/Channel/MessageList/items.ts).
//
// A message, poll, event card or delivered reminder by someone the
// reader blocked
// (core/blocks.ts) is a "blocked" row, a placeholder: one for each,
// never run together, under a key of its own so that a list does not
// take the row opened for the placeholder grown. Once the reader opened
// it (its id is in `opened`) it is its own kind again with `opened` set,
// and never continues the row before. The day lines and the "New" line
// go where they would with nobody blocked.
export type GroupedRow =
  | {
      kind: "message";
      key: string;
      message: Message;
      continued: boolean;
      opened?: true;
    }
  | { kind: "poll"; key: string; message: Message; opened?: true }
  | { kind: "scheduledEvent"; key: string; message: Message; opened?: true }
  // An event's start, change or cancel line, at a reminder's size.
  | { kind: "eventLine"; key: string; message: Message }
  | { kind: "reminder"; key: string; message: Message; opened?: true }
  | { kind: "system"; key: string; message: Message }
  | { kind: "blocked"; key: string; message: Message }
  | { kind: "day" | "new"; key: string; label: string };

const NOBODY: ReadonlySet<string> = new Set();

// The row a message is drawn as, apart from the lines above it.
// `continued` is asked only where a message's own row is drawn. A
// thread draws every reply as a message: none there is a system row.
function messageRow(
  message: Message,
  continued: () => boolean,
  inThread: boolean,
  blocked: BlockedIds,
  opened: ReadonlySet<string>,
): GroupedRow {
  const view = blockView(message, blocked, opened);
  if (view === "hidden")
    return { kind: "blocked", key: `blocked-${message.id}`, message };
  const mark = view === "opened" ? { opened: true as const } : {};
  if (!inThread) {
    // A poll is a system message on the wire but a card under its
    // author on screen (core/polls), so it is asked about first.
    if (isPollRow(message))
      return { kind: "poll", key: message.id, message, ...mark };
    // An event's card likewise (core/scheduledEvents).
    if (isEventCard(message))
      return { kind: "scheduledEvent", key: message.id, message, ...mark };
    if (isReminderRow(message))
      return { kind: "reminder", key: message.id, message, ...mark };
    if (isEventLine(message))
      return { kind: "eventLine", key: message.id, message };
    if (isSystemRow(message))
      return { kind: "system", key: message.id, message };
  }
  return {
    kind: "message",
    key: message.id,
    message,
    // An opened row never runs on. Nor does the row after a placeholder:
    // its author is someone else, or it is a placeholder or opened too.
    continued: view !== "opened" && continued(),
    ...mark,
  };
}

export function groupedRows(
  messages: Message[],
  newAfter: string | null,
  myUserId: string,
  now: Date = new Date(),
  // The people the reader blocked, and the ids of the rows of theirs the
  // reader opened: nobody and none unless given.
  blocked: BlockedIds = NOBODY,
  opened: ReadonlySet<string> = NOBODY,
): GroupedRow[] {
  const firstNew = firstNewMessageId(messages, newAfter, myUserId);
  const rows: GroupedRow[] = [];
  messages.forEach((message, index) => {
    const previous = messages[index - 1];
    const day =
      message.createdAt && startsDay(message, previous)
        ? dayLabel(timestampDate(message.createdAt), now)
        : null;
    if (message.id === firstNew) {
      // On a day boundary the two share one line, in the "New" colour.
      rows.push({
        kind: "new",
        key: `new-${message.id}`,
        label: day ? `${day} · New` : "New",
      });
    } else if (day) {
      rows.push({ kind: "day", key: `day-${message.id}`, label: day });
    }
    rows.push(
      messageRow(
        message,
        () => continues(message, previous, firstNew, false),
        false,
        blocked,
        opened,
      ),
    );
  });
  return rows;
}

// Where a thread's "New" line goes: above the oldest of its unread
// replies, which are the newest `unread` replies by others (the server's
// count, ThreadSummary.unread_count). Above the oldest held reply by
// others when fewer are held; none when nothing is unread.
export function firstUnreadReplyId(
  replies: Message[],
  unread: number,
  myUserId: string,
): string | undefined {
  if (unread <= 0) return undefined;
  const others = replies.filter(
    (reply) => !reply.deleted && reply.author?.id !== myUserId,
  );
  return others[Math.max(0, others.length - unread)]?.id;
}

// A thread's replies for a list, oldest first, by a thread's rules: no
// day lines (each reply's time carries its day), and the "New" line above
// firstNewId. A reply by someone blocked is a placeholder until opened,
// as in the channel (`blocked`, `opened`: nobody and none unless given).
export function threadRows(
  replies: Message[],
  firstNewId: string | undefined,
  blocked: BlockedIds = NOBODY,
  opened: ReadonlySet<string> = NOBODY,
): GroupedRow[] {
  const rows: GroupedRow[] = [];
  replies.forEach((reply, index) => {
    if (reply.id === firstNewId)
      rows.push({ kind: "new", key: `new-${reply.id}`, label: "New" });
    rows.push(
      messageRow(
        reply,
        () => continues(reply, replies[index - 1], firstNewId, true),
        true,
        blocked,
        opened,
      ),
    );
  });
  return rows;
}
