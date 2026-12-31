import { type Space, SpaceRole } from "@stoop/gen/stoop/chat/v1/space_pb";
import {
  MemberRemovedSchema,
  type ServerEvent,
  ServerEventSchema,
} from "@stoop/gen/stoop/realtime/v1/realtime_pb";
import { create } from "@bufbuild/protobuf";

// The rules of a space's menu, behind the three dots in the pane's
// header (PaneHeader, useSpaceMenu), and of leaving the space from it.

export type SpaceMenuAction = "leave";

export type SpaceMenuItem = {
  action: SpaceMenuAction;
  label: string;
  // Drawn in the danger colour.
  danger: boolean;
};

// What the reader is asked first, and what the menu's item says, in
// web's words.
export const LEAVE_ACTION = "Leave space";

// What the menu holds, in order: Leave space, for anyone but the
// owner, whom the server refuses until ownership is transferred. A
// menu that holds nothing has no button.
export function spaceMenuItems(space: Pick<Space, "myRole">): SpaceMenuItem[] {
  const items: SpaceMenuItem[] = [];
  if (space.myRole !== SpaceRole.OWNER) items.push({ action: "leave", label: LEAVE_ACTION, danger: true });
  return items;
}

// What the button, and the sheet it opens, say to a screen reader, as
// web's.
export function optionsLabel(spaceName: string): string {
  return `Options for ${spaceName}`;
}

export const LEAVE_CONFIRM = "Leave";
export function leaveConfirm(spaceName: string): { title: string; body: string } {
  return {
    title: `Leave ${spaceName}?`,
    body: "You won't see this space or anything in it. Coming back requires a new invite.",
  };
}

// What a refusal is headed, over the server's reason.
export const LEAVE_REFUSED = "Couldn't leave the space";

// What a leave out to the server is held under, whichever pane of the
// space asked.
export function leaveKey(serverId: string, spaceId: string): string {
  return `${serverId}:${spaceId}`;
}

// The event the server sends the space when someone leaves it
// (internal/chat removeFromSpace), told to this device too, which
// can't know whether the server's has come. `readerId` is the reader's
// own, "" when it isn't known.
export function spaceLeftEvent(spaceId: string, readerId: string): ServerEvent {
  return create(ServerEventSchema, {
    payload: {
      case: "memberRemoved",
      value: create(MemberRemovedSchema, { spaceId, userId: readerId, kicked: false }),
    },
  });
}
