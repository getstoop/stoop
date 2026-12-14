import { Code, ConnectError } from "@connectrpc/connect";
import {
  type BotState,
  botMayValue,
  botPostsIntoValue,
  botState,
  botStateNotice,
} from "@stoop/core/botAccess";
import { presenceLabel } from "@stoop/core/presence";
import type { SharedSpace } from "@stoop/core/profile";
import { InstanceRole, type PublicProfile, type User } from "@stoop/gen/stoop/auth/v1/auth_pb";
import type { BotAccess } from "@stoop/gen/stoop/integrations/v1/bot_pb";
import type { ServerEvent } from "@stoop/gen/stoop/realtime/v1/realtime_pb";
import type { ChannelNames } from "../../api/botAccess";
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
// read live. `hookChannels` are the channels a bot's webhooks post into,
// when the profile shows them: only those channels' renames and
// deletions change what it says.
export function staleAfter(
  payload: ServerEvent["payload"],
  userId: string,
  myUserId: string | undefined,
  hookChannels?: ReadonlySet<string>,
): boolean {
  switch (payload.case) {
    case "channelUpdated":
      return !!hookChannels?.has(payload.value.id);
    case "channelDeleted":
      return !!hookChannels?.has(payload.value.channelId);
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
  // By space ID: a line each for "It may" and "Posts into" ("" when it
  // posts into nothing there).
  spaces: Record<string, { may: string; postsInto: string }>;
};

export function botView(
  access: BotAccess | undefined,
  channels: ChannelNames,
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
      spaces[entry.spaceId] = {
        may: botMayValue(entry.permissions, row.space.name),
        postsInto: botPostsIntoValue(entry.webhooks, (id) => channels[id]),
      };
    }
  }
  return {
    state,
    notice: botStateNotice(state, name),
    by: creator ? creator.displayName || creator.username : undefined,
    spaces,
  };
}

// The channels the webhooks on a bot's profile post into.
export function hookChannelIds(access: BotAccess | undefined): Set<string> {
  return new Set((access?.spaces ?? []).flatMap((entry) => entry.webhooks.map((hook) => hook.channelId)));
}
