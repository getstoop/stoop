import { create } from "@bufbuild/protobuf";
import type { DirectMessage } from "../gen/stoop/chat/v1/chat_pb";
import { type Member, MemberSchema } from "../gen/stoop/chat/v1/member_pb";
import type { MessageAuthor } from "../gen/stoop/chat/v1/message_pb";
import { SpaceRole } from "../gen/stoop/chat/v1/space_pb";
import { sameDay } from "./dates";

// How a direct message is named, drawn and counted, for web's DM list and
// header and the phone's Messages tab. Web keeps the list in its query
// cache (api/dms.ts); the phone in its own store.

// The other person in a 1:1 DM (the first participant who isn't me).
export function dmOther(
  dm: DirectMessage,
  meId: string | undefined,
): MessageAuthor | undefined {
  return dm.participants.find((p) => p.id !== meId) ?? dm.participants[0];
}

// Everyone but me, in the order the server lists them.
export function dmOthers(
  dm: DirectMessage,
  meId: string | undefined,
): MessageAuthor[] {
  return dm.participants.filter((p) => p.id !== meId);
}

// More than two people. Membership is fixed when the conversation is
// created, so counting is a reliable test. A group has no name of its
// own, so its title and face are made from who is in it.
export function dmIsGroup(dm: DirectMessage): boolean {
  return dm.participants.length > 2;
}

// Only me: the conversation a person has with themselves, for notes and
// lists nobody else reads. The server makes nothing special of it, so
// counting is the test here too.
export function dmIsNotes(dm: DirectMessage): boolean {
  return dm.participants.length === 1;
}

// Whether the list's search field keeps a conversation: what was typed
// is somewhere in the name or the handle of someone in it. My own name
// finds only my notes, or every conversation would match it. An empty
// search keeps everything.
export function dmMatches(
  dm: DirectMessage,
  meId: string | undefined,
  query: string,
): boolean {
  const q = query.trim().replace(/^@/, "").toLowerCase();
  if (q === "") return true;
  const others = dmOthers(dm, meId);
  return (others.length > 0 ? others : dm.participants).some(
    (p) =>
      p.displayName.toLowerCase().includes(q) ||
      p.username.toLowerCase().includes(q),
  );
}

// Everyone in a conversation as the members a mention typed in it may
// name: a conversation has no space, so its people are its participants.
// `addressable` leaves out a deactivated account, as a space's member
// list does: someone to read old messages by, not to mention now.
export function dmMembers(dm: DirectMessage, addressable = false): Member[] {
  const people = addressable
    ? dm.participants.filter((p) => !p.deactivated)
    : dm.participants;
  return people.map((p) =>
    create(MemberSchema, {
      userId: p.id,
      username: p.username,
      displayName: p.displayName,
      avatarFileId: p.avatarFileId,
      role: SpaceRole.MEMBER,
    }),
  );
}

// The other person in a 1:1 DM when they deleted their account or an
// admin deactivated it: the conversation stays readable but takes no more
// messages. Undefined for a group, my own notes, or someone still here.
export function dmClosedOther(
  dm: DirectMessage | undefined,
  meId: string | undefined,
): MessageAuthor | undefined {
  if (!dm || dmIsGroup(dm) || dmIsNotes(dm)) return undefined;
  const other = dmOther(dm, meId);
  return other?.deleted || other?.deactivated ? other : undefined;
}

// What a closed 1:1 (dmClosedOther) says where its composer would be:
// why, the part drawn bold, then what is left to do.
export function dmClosedNotice(other: MessageAuthor): {
  why: string;
  rest: string;
} {
  const name = personName(other);
  return {
    why: other.deleted
      ? `${name} deleted their account.`
      : `${name}'s account is deactivated.`,
    rest: "You can still read this conversation.",
  };
}

export function personName(p: MessageAuthor | undefined): string {
  return p?.displayName || p?.username || "";
}

export function dmTitle(dm: DirectMessage, meId: string | undefined): string {
  const others = dmOthers(dm, meId);
  if (dmIsGroup(dm)) {
    if (others.length === 0) return "Just you";
    const names = others.slice(0, 2).map(personName);
    const rest = others.length - names.length;
    if (rest === 0) return names.join(" and ");
    if (rest === 1) return `${names.join(", ")} and ${personName(others[2])}`;
    return `${names.join(", ")} and ${rest} others`;
  }
  const name = personName(dmOther(dm, meId));
  if (dmIsNotes(dm) && name) return `${name} (you)`;
  return name || "…";
}

// Everyone a conversation is with, in full: what a list row's tooltip
// says when its title is cut short or stops at "and 3 others".
export function dmPeople(dm: DirectMessage, meId: string | undefined): string {
  if (!dmIsGroup(dm)) return dmTitle(dm, meId);
  const names = dmOthers(dm, meId).map(personName).filter(Boolean);
  return names.length > 0 ? names.join(", ") : dmTitle(dm, meId);
}

// The one or two faces a conversation shows: the other person, or the
// first two of a group.
export function dmFaces(
  dm: DirectMessage,
  meId: string | undefined,
): MessageAuthor[] {
  if (!dmIsGroup(dm)) {
    const other = dmOther(dm, meId);
    return other ? [other] : [];
  }
  const others = dmOthers(dm, meId);
  return (others.length > 0 ? others : dm.participants).slice(0, 2);
}

// The number a conversation's row shows, and with it whether the row is
// bold: the reader's unread activity items there, thread items included,
// as the server counts them (ListDirectMessages unread_count, which no
// event moves on the client). None while it is muted: the server counts
// none then, and a mute set here shows before the list answers again.
export function dmUnreadCount(dm: DirectMessage): number {
  return dm.channel && !dm.channel.muted ? dm.channel.unreadCount : 0;
}

// What the rail's Messages badge shows: the rows' numbers added up, so
// the badge is the sum of what you can see. It counts items as the rows
// do, a direct message's or a thread reply's, so a thread-only reply
// raises it too.
export function dmUnreadTotal(dms: DirectMessage[] | undefined): number {
  let total = 0;
  for (const dm of dms ?? []) {
    // A closed conversation has no row to open, so it counts for nothing
    // until a message brings it back.
    if (!dm.closed) total += dmUnreadCount(dm);
  }
  return total;
}

// The line under a conversation's name: its newest message, said as
// from you or, in a group, from whom; a 1:1's other person needs no
// name, it is in the title. Empty when there is none to show.
export function dmPreview(dm: DirectMessage, meId: string | undefined): string {
  const last = dm.lastMessage;
  if (!last) return "";
  if (last.deleted) return "Message deleted";
  // In my own notes every line is mine, so none says so.
  if (dmIsNotes(dm)) return last.preview;
  if (last.author?.id && last.author.id === meId) return `You: ${last.preview}`;
  const who = personName(last.author);
  if (dmIsGroup(dm) && who) return `${who}: ${last.preview}`;
  return last.preview;
}

// Web's list row under the name: the preview, or a placeholder in a
// conversation nobody has written in yet, so the row keeps its two lines.
// The phone's row leaves that line empty, so it calls dmPreview.
export function dmRowPreview(
  dm: DirectMessage,
  meId: string | undefined,
): string {
  if (!dm.lastMessage) return "No messages yet";
  return dmPreview(dm, meId);
}

// When a conversation last moved, where a row has room for a word: the
// time today, the weekday within the week, then the date, with the year
// only when it differs.
export function dmTime(d: Date, now: Date = new Date()): string {
  if (sameDay(d, now)) {
    return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  }
  // Calendar days, not 24-hour spans: a clock change makes one day 23 or
  // 25 hours long.
  const startOf = (x: Date) =>
    new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((startOf(now) - startOf(d)) / 86400000);
  if (days < 7) return d.toLocaleDateString([], { weekday: "short" });
  return d.toLocaleDateString([], {
    month: "short",
    day: "numeric",
    ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}),
  });
}
