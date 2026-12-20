import { Code, ConnectError } from "@connectrpc/connect";
import {
  type BotState,
  botMayValue,
  botState,
  botStateNotice,
} from "@stoop/core/botAccess";
import { isBot } from "@stoop/core/identity";
import { presenceLabel } from "@stoop/core/presence";
import type { SharedSpace } from "@stoop/core/profile";
import { InstanceRole, type PublicProfile, type User } from "@stoop/gen/stoop/auth/v1/auth_pb";
import type { BotAccess } from "@stoop/gen/stoop/integrations/v1/bot_pb";
import type { ServerEvent } from "@stoop/gen/stoop/realtime/v1/realtime_pb";
import type { Presence } from "../../realtime/presence";

// Why a profile can't be shown: the sign-in over, nobody with that ID,
// or the server out of reach.
export type ProfileFailure = "ended" | "gone" | "failed";

export function profileFailure(err: unknown): ProfileFailure {
  if (err instanceof ConnectError) {
    if (err.code === Code.Unauthenticated) return "ended";
    if (err.code === Code.NotFound) return "gone";
  }
  return "failed";
}

// Who the profile is of, and who is reading it.
export type Person = { profile: PublicProfile; me: User; token: string };

export type ProfileState = { person: Person | null; failure: ProfileFailure | null };

export const NOTHING_YET: ProfileState = { person: null, failure: null };

// A profile already shown stays when a later request can't reach the
// server.
export function afterFailure(before: ProfileState, failure: ProfileFailure): ProfileState {
  return failure === "failed" && before.person ? before : { person: null, failure };
}

// Whether an event may have changed what the screen shows. Presence is
// read live.
export function staleAfter(payload: ServerEvent["payload"], userId: string, myUserId: string | undefined): boolean {
  switch (payload.case) {
    case "ready":
    // The reader's own spaces, any of which may be one they share.
    case "spaceJoined":
    case "spaceUpdated":
    case "spaceDeleted":
      return true;
    case "memberRemoved":
      return payload.value.userId === userId || payload.value.userId === myUserId;
    // The reader's own role decides whether a bot's access is theirs to
    // see (GetBotAccess), so a change to it asks again too.
    case "memberRoleChanged":
      return payload.value.userId === userId || payload.value.userId === myUserId;
    case "memberJoined":
    case "memberUpdated":
      return payload.value.userId === userId;
    default:
      return false;
  }
}

// Whether the profile offers Message (Your notes on the reader's own): a
// bot can't be messaged, and nobody can start a conversation with an
// account an admin deactivated (the server refuses), which says nothing
// more about it here.
export function offersMessage(profile: PublicProfile, self: boolean): boolean {
  return self || (!isBot(profile.kind) && !profile.deactivated);
}

// Operating the server is told through a membership; the reader knows
// it of themselves without one.
export function isServerAdmin(person: Person, spaces: SharedSpace[]): boolean {
  const { me, profile } = person;
  if (me.id === profile.id) return me.role === InstanceRole.ADMIN;
  return spaces.some(({ member }) => member.instanceAdmin);
}

// "Online", "Do not disturb": the dot's words as a label.
export function presenceWords({ online, dnd, mobile }: Presence): string {
  const words = presenceLabel(online, dnd, mobile);
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// "Active yesterday": when someone offline last used the app, counted
// in the reader's own calendar days, so a time late last night is
// yesterday even an hour later. A time ahead of the reader's clock is
// today.
export function lastActiveWords(at: Date, now: Date): string {
  const midnight = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  // Rounded, as a day either side of a clock change is 23 or 25 hours.
  const days = Math.round((midnight(now) - midnight(at)) / 86_400_000);
  if (days <= 0) return "Active today";
  if (days === 1) return "Active yesterday";
  if (days < 7) return `Active ${days} days ago`;
  if (days < 30) return ago(Math.floor(days / 7), "week");
  if (days < 365) return ago(Math.max(1, Math.floor(days / 30)), "month");
  return "Active over a year ago";
}

function ago(count: number, unit: string): string {
  return `Active ${count} ${unit}${count === 1 ? "" : "s"} ago`;
}

// "14 March 2025", in the reader's locale.
export function longDate(date: Date): string {
  return date.toLocaleDateString(undefined, { dateStyle: "long" });
}

// What a bot's profile adds for a reader who oversees some of its
// spaces: whether it runs, who added it, and per shared space what it
// may do and where it posts. `access` is unset until it has loaded, and
// empty for anyone else (an ordinary member, or an account that is not a
// bot), which adds nothing. A deactivated bot's spaces say nothing of its
// access.
export type BotView = {
  state: BotState;
  // Words for the notice over the profile; "" for a bot that runs.
  notice: string;
  // Who added it, when the reader may know.
  by: string | undefined;
  // By space ID: the line for "It may".
  spaces: Record<string, { may: string }>;
};

export function botView(
  access: BotAccess | undefined,
  name: string,
  rows: SharedSpace[],
): BotView {
  const state = access ? botState(access) : "active";
  const creator = access?.creator;
  const spaces: BotView["spaces"] = {};
  if (access && state !== "deactivated") {
    for (const entry of access.spaces) {
      const row = rows.find(({ space }) => space.id === entry.spaceId);
      if (!row) continue;
      spaces[entry.spaceId] = { may: botMayValue(entry.permissions, row.space.name) };
    }
  }
  return {
    state,
    notice: botStateNotice(state, name),
    by: creator ? creator.displayName || creator.username : undefined,
    spaces,
  };
}
