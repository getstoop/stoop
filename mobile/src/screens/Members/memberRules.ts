import type { Outcome } from "@stoop/core/channelScreen";
import { isBot } from "@stoop/core/identity";
import {
  MEMBER_GROUP_LABELS,
  MEMBER_GROUPS,
  memberGroupHeading,
  memberName,
  splitMembers,
} from "@stoop/core/members";
import { roleLabel } from "@stoop/core/permissions";
import { presenceLabel } from "@stoop/core/presence";
import type { Member } from "@stoop/gen/stoop/chat/v1/member_pb";
import { SpaceRole } from "@stoop/gen/stoop/chat/v1/space_pb";
import type { ServerEvent } from "@stoop/gen/stoop/realtime/v1/realtime_pb";
import type { Presence, PresenceRoster } from "../../realtime/presence";

// The rules of the Members screen: what it shows for what it holds,
// which events make its list stale, the groups it is drawn in, and
// what a row says aloud.

// The list as the screen holds it: the members once an answer is in, or
// why there is none.
export type MembersLoad = { members: Member[] | null; failure: Outcome | null };

export const NO_LIST: MembersLoad = { members: null, failure: null };

// What is held after an answer. A list already shown stays when a later
// request can't reach the server: it is asked for again on the next
// event or return to the screen.
export function afterAnswer(before: MembersLoad, answer: { members: Member[] } | { failure: Outcome }): MembersLoad {
  if ("members" in answer) return { members: answer.members, failure: null };
  if (answer.failure === "failed" && before.members) return before;
  return { members: null, failure: answer.failure };
}

export type MembersView = Outcome | "loading" | "list";

// What the screen shows: the channel's own loss first (`outcome`, from
// its log), then the list's; the skeleton until both the channel
// (`known`) and the list are in.
export function membersView(outcome: Outcome | null, known: boolean, load: MembersLoad): MembersView {
  if (outcome) return outcome;
  if (load.failure) return load.failure;
  return known && load.members ? "list" : "loading";
}

// Whether an event from the server's socket may have changed who the
// list holds or what it says of them, which is then asked for again, as
// web's member queries are: Ready after a reconnect, someone joining or
// leaving the space, their role or their profile changing, and, for a
// private channel (`closed`), someone joining or leaving it. Never
// presence, which the rows read live.
export function staleAfter(
  payload: ServerEvent["payload"],
  spaceId: string,
  channelId: string,
  closed: boolean,
): boolean {
  switch (payload.case) {
    case "ready":
      return true;
    case "memberJoined":
    case "memberRoleChanged":
    case "memberUpdated":
    case "memberRemoved":
      return payload.value.spaceId === spaceId;
    case "channelMemberJoined":
    case "channelMemberLeft":
      return closed && payload.value.channelId === channelId;
    default:
      return false;
  }
}

// The roster the list is grouped and dotted by: the socket's, or, while
// it has none to give (the app back from the background, the socket
// dropped, a reconnect not yet answered), the last one it gave this
// screen (`held`), so the list does not fall to Offline and come back.
// Before any has been known there is none, and nobody is online.
export function shownRoster(
  live: PresenceRoster | undefined,
  held: PresenceRoster | undefined,
): PresenceRoster | undefined {
  return live ?? held;
}

export type MemberSection = { key: string; title: string; data: Member[] };

// The list in web's groups (core/members), each under its heading with
// its count, a group of nobody left out. Before the socket has said who
// is online (`roster` undefined) nobody is, as on web.
export function memberSections(members: Member[], roster: PresenceRoster | undefined): MemberSection[] {
  const groups = splitMembers(members, new Set(Object.keys(roster ?? {})), "");
  return MEMBER_GROUPS.filter((group) => groups[group].length > 0).map((group) => ({
    key: group,
    title: memberGroupHeading(MEMBER_GROUP_LABELS[group], groups[group].length),
    data: groups[group],
  }));
}

// The badge at a row's right: the role of anyone who is not a plain
// member, in web's words; nothing for a member.
export function roleBadge(member: Member): string {
  return member.role === SpaceRole.MEMBER ? "" : roleLabel(member.role);
}

// A row read aloud, one stop per person: their name ("you" on the
// reader's own), handle, that they are a bot, their role where it is
// not plain member, and their presence once it is known. A bot's role
// says what it is, so it is said once. A bot has no presence.
export function memberRowLabel(member: Member, self: boolean, presence: Presence | undefined): string {
  const bot = isBot(member.kind);
  return [
    memberName(member),
    self ? "you" : "",
    `@${member.username}`,
    bot && member.role !== SpaceRole.BOT ? "Bot" : "",
    roleBadge(member),
    !bot && presence ? presenceLabel(presence.online, presence.dnd, presence.mobile) : "",
  ]
    .filter((part) => part !== "")
    .join(", ");
}
