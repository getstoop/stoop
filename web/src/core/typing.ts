import type { Member } from "../gen/stoop/chat/v1/member_pb";
import type { BlockedIds } from "./blocks";
import { memberName } from "./members";

// Who is typing, and the line that says so. Hints arrive as UserTyping
// (docs/architecture/realtime.md → Typing); nothing says someone stopped,
// so each hint lasts a few seconds unless it is refreshed.

// How long a typing hint stays visible without a refresh.
export const TYPING_TTL_MS = 5000;

// typingKey → userId → expiry (ms since epoch).
export type TypingHints = Record<string, Record<string, number>>;

// Where typing hints are kept: a channel's own composer, or one thread's.
export function typingKey(channelId: string, threadRootId = ""): string {
  return threadRootId ? `${channelId}/${threadRootId}` : channelId;
}

// The hints once someone types, or types on.
export function withTyping(
  hints: TypingHints,
  key: string,
  userId: string,
  now: number,
): TypingHints {
  return {
    ...hints,
    [key]: { ...hints[key], [userId]: now + TYPING_TTL_MS },
  };
}

// The hints still standing: the same object when none has run out.
export function withoutExpired(hints: TypingHints, now: number): TypingHints {
  const standing: TypingHints = {};
  let changed = false;
  for (const [key, users] of Object.entries(hints)) {
    const live = Object.fromEntries(
      Object.entries(users).filter(([, until]) => until > now),
    );
    if (Object.keys(live).length !== Object.keys(users).length) changed = true;
    if (Object.keys(live).length > 0) standing[key] = live;
  }
  return changed ? standing : hints;
}

// The names to show for one key's hints. Nobody the reader blocked is
// named, and nobody at all before the block list has had its answer
// (blocked undefined). Someone not among the members is left out.
export function typingNames(
  users: Record<string, number> | undefined,
  members: readonly Member[] | undefined,
  blocked: BlockedIds | undefined,
): string[] {
  if (!users || !blocked) return [];
  return Object.keys(users)
    .filter((id) => !blocked.has(id))
    .map((id) => members?.find((member) => member.userId === id))
    .filter((member): member is Member => !!member)
    .map(memberName);
}

// The line itself, empty when there is nobody to name.
export function typingLine(names: readonly string[]): string {
  if (names.length === 0) return "";
  if (names.length === 1) return `${names[0]} is typing…`;
  if (names.length === 2) return `${names[0]} and ${names[1]} are typing…`;
  return "Several people are typing…";
}
