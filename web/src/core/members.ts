import type { Member } from "../gen/stoop/chat/v1/member_pb";
import { isBot } from "./identity";

// Who a list of members shows and how: what each is called, the people
// of a private channel, and the groups web's members panel and the
// mobile app's Members screen split them into.

export function memberName(member: Member): string {
  return member.displayName || member.username;
}

// `needle` already lowercased.
export function matches(member: Member, needle: string): boolean {
  return (
    member.username.toLowerCase().includes(needle) ||
    member.displayName.toLowerCase().includes(needle)
  );
}

// A private channel's people: its user ids (ListChannelMembers, in the
// order they were added) joined with the space's members, which have the
// rest about each. An id the space's list does not hold is left out.
export function channelPeople(members: Member[], userIds: string[]): Member[] {
  const byId = new Map(members.map((member) => [member.userId, member]));
  return userIds
    .map((id) => byId.get(id))
    .filter((member): member is Member => !!member);
}

export type MemberGroups = {
  online: Member[];
  offline: Member[];
  bots: Member[];
};

// The three groups a list shows, each in the order given (the server's
// role order), narrowed to the search when there is one. A bot is never
// online: it holds no socket, so it gets its own group rather than
// sitting with the people who went to bed.
export function splitMembers(
  members: Member[],
  online: Set<string>,
  query: string,
): MemberGroups {
  const needle = query.trim().toLowerCase();
  const shown = needle
    ? members.filter((member) => matches(member, needle))
    : members;
  const people = shown.filter((member) => !isBot(member.kind));
  return {
    online: people.filter((member) => online.has(member.userId)),
    offline: people.filter((member) => !online.has(member.userId)),
    bots: shown.filter((member) => isBot(member.kind)),
  };
}

// The groups in the order they are listed, and what each is called.
export const MEMBER_GROUPS = ["online", "offline", "bots"] as const;
export const MEMBER_GROUP_LABELS: Record<keyof MemberGroups, string> = {
  online: "Online",
  offline: "Offline",
  bots: "Bots",
};

// A group's heading: its label and how many it holds.
export function memberGroupHeading(label: string, count: number): string {
  return `${label} · ${count}`;
}
