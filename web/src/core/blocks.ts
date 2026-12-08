import type { Message } from "../gen/stoop/chat/v1/message_pb";
import { isPollRow } from "./polls";
import { isReminderRow } from "./reminders";
import { isEventCard } from "./scheduledEvents";

// Hiding what a blocked person wrote is the reader's app's doing: the
// server sends every row, and a timeline draws a placeholder in place of
// theirs (docs/architecture/permissions.md → Blocks).

// The ids of the people the reader has blocked.
export type BlockedIds = ReadonlySet<string>;

export const blockedIds = (
  users: readonly { id: string }[] | undefined,
): BlockedIds => new Set(users?.map((user) => user.id));

// Whether a row is one a block hides: a message, a poll, a delivered
// reminder or an event's card by someone blocked. Not another system row
// (joined, renamed, pinned, poll closed, an event's start or change
// line), and not a deleted root's placeholder, which shows nothing of
// theirs.
export function isByBlocked(message: Message, blocked: BlockedIds): boolean {
  if (message.deleted || !message.author) return false;
  if (
    message.event &&
    !isPollRow(message) &&
    !isReminderRow(message) &&
    !isEventCard(message)
  )
    return false;
  return blocked.has(message.author.id);
}

// How a timeline draws a row by someone blocked: "hidden" as a
// placeholder, or "opened" once the reader asked to see that one (its id
// is in opened) — its full row, marked, which never runs on from the row
// before. Undefined for every other row.
export type BlockView = "hidden" | "opened";

export function blockView(
  message: Message,
  blocked: BlockedIds,
  opened: ReadonlySet<string>,
): BlockView | undefined {
  if (!isByBlocked(message, blocked)) return undefined;
  return opened.has(message.id) ? "opened" : "hidden";
}

export const isHidden = (
  message: Message,
  blocked: BlockedIds,
  opened: ReadonlySet<string>,
): boolean => blockView(message, blocked, opened) === "hidden";

// The faces on a thread's summary line, without anyone blocked.
export const unblockedFaces = <Author extends { id: string }>(
  authors: readonly Author[],
  blocked: BlockedIds,
): Author[] => authors.filter((author) => !blocked.has(author.id));
