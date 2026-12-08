import { canCreateInvites, canDeleteAnyMessage } from "@stoop/core/permissions";
import type { Space } from "@stoop/gen/stoop/chat/v1/space_pb";

// The rules of the row of buttons under a space's name (SpaceActions):
// which it holds, in order, as web's row in the space's sidebar header.

export type SpaceAction = "invite" | "copyLink" | "mute" | "events" | "reports";

// Copy link, Mute and Events are everyone's. Invite people is for those
// who may make invites, and Reports for the space's moderators, who
// review them on mobile's Reports screen (web asks for managing the
// space too, its reports being in Space settings).
export function spaceActions(space: Space): SpaceAction[] {
  const actions: SpaceAction[] = [];
  if (canCreateInvites(space)) actions.push("invite");
  actions.push("copyLink", "mute", "events");
  if (canDeleteAnyMessage(space)) actions.push("reports");
  return actions;
}

// What the Reports button says to a screen reader.
export function reportsLabel(open: number): string {
  return open > 0 ? `Reports, ${open} open` : "Reports";
}
