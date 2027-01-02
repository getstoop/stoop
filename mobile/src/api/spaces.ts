import type { Permission } from "@stoop/gen/stoop/access/v1/access_pb";
import type { Space } from "@stoop/gen/stoop/chat/v1/space_pb";
import type { SpaceCreationPolicy } from "@stoop/gen/stoop/instance/v1/instance_pb";
import type { ServerEvent } from "@stoop/gen/stoop/realtime/v1/realtime_pb";
import { eventSpaceId } from "./channels";
import { authClient, chatClient, instanceClient } from "./clients";
import { joinFailure } from "./invites";

// The Spaces tab's rail: the spaces the signed-in account is in, in the
// order it joined them (as web's rail), each carrying what is waiting in
// it (`hasUnread`, `alertCount`, `muted`, the caller's own). A snapshot,
// fetched on opening, on pull, on coming back to the app, and again when
// the realtime socket says it could have changed (`touchesSpaces`).

const TIMEOUT_MS = 10000;

export async function loadSpaces(origin: string, token: string, signal?: AbortSignal): Promise<Space[]> {
  const { spaces } = await chatClient(origin, token).listSpaces({}, { signal, timeoutMs: TIMEOUT_MS });
  return spaces;
}

// What says whether the account may create a space on its server
// (core/permissions canCreateSpace): its permissions there, whom the
// server lets create one, and the spaces it is in.
export type SpaceCreation = { permissions: Permission[]; policy: SpaceCreationPolicy; spaces: Space[] };

export async function loadSpaceCreation(origin: string, token: string, signal: AbortSignal): Promise<SpaceCreation> {
  const options = { signal, timeoutMs: TIMEOUT_MS };
  const [me, status, spaces] = await Promise.all([
    authClient(origin, token).getMe({}, options),
    instanceClient(origin).getInstanceStatus({}, options),
    loadSpaces(origin, token, signal),
  ]);
  return { permissions: me.permissions, policy: status.spaceCreation, spaces };
}

// How creating a space went, told apart as a join is (api/invites.ts
// joinFailure). Unreachable doesn't mean it wasn't made: the answer may
// be all that was lost.
export type CreateOutcome =
  | { kind: "created"; spaceId: string }
  | { kind: "refused"; message: string }
  | { kind: "unreachable" }
  | { kind: "ended" };

export async function createSpace(origin: string, token: string, name: string): Promise<CreateOutcome> {
  try {
    const { space } = await chatClient(origin, token).createSpace({ name }, { timeoutMs: TIMEOUT_MS });
    return space ? { kind: "created", spaceId: space.id } : { kind: "unreachable" };
  } catch (err) {
    return joinFailure(err);
  }
}

// The caller's own mute of a space, which mutes every channel in it.
// Told to the caller's other devices (SpaceMuted).
export async function setSpaceMuted(origin: string, token: string, spaceId: string, muted: boolean) {
  await chatClient(origin, token).setSpaceMuted({ spaceId, muted }, { timeoutMs: TIMEOUT_MS });
}

// The caller's own way out of a space; the server refuses its owner.
// It tells the space the caller has gone (MemberRemoved).
export async function leaveSpace(origin: string, token: string, spaceId: string) {
  await chatClient(origin, token).leaveSpace({ spaceId }, { timeoutMs: TIMEOUT_MS });
}

// "1 mention", "3 mentions": a badge's count as a screen reader says it.
export function mentionLabel(n: number): string {
  return n === 1 ? "1 mention" : `${n} mentions`;
}

// Whether an event could change the rail: a space joined (SpaceJoined
// is the account's own; leaving, being removed and a space deleted are
// among the next), or anything that could change what one space's
// channels show (`eventSpaceId`), in any space, since each is also what
// the space's mark and badge are counted from. Ready follows a
// reconnect, when anything may have been missed, and ActivityRead names
// no space but can lower any space's badge. An event in a direct
// message is no space's. A space's reports changing (ReportsChanged, to
// its moderators alone) and a role changing in it reload too, for the
// space's count of open reports (`openReportCount`, a moderator's
// alone): a promotion or a demotion sends no ReportsChanged.
export function touchesSpaces(event: ServerEvent): boolean {
  switch (event.payload.case) {
    case "ready":
    case "activityRead":
    case "spaceJoined":
    case "reportsChanged":
    case "memberRoleChanged":
      return true;
  }
  const spaceId = eventSpaceId(event);
  return spaceId !== undefined && spaceId !== "";
}
