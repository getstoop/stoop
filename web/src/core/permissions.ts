import { Permission } from "../gen/stoop/access/v1/access_pb";
import {
  type Channel,
  ChannelPostPolicy,
} from "../gen/stoop/chat/v1/channel_pb";
import type { Message } from "../gen/stoop/chat/v1/message_pb";
import { type Space, SpaceRole } from "../gen/stoop/chat/v1/space_pb";

// What the caller may do is the server's answer, not a table kept here:
// Space.my_permissions, and GetMe's permissions for the instance, both
// already narrowed to the credential in use. These read it only to hide
// controls; the server enforces. Roles remain for display and for who may
// act on whom.

export function can(space: Space | undefined, permission: Permission): boolean {
  return !!space && space.myPermissions.includes(permission);
}

export const canCreateInvites = (space: Space) =>
  can(space, Permission.INVITES_CREATE);

// Seeing everyone's invites and revoking them; without it a person who
// may invite sees and revokes only their own.
export const canManageInvites = (space: Space) =>
  can(space, Permission.INVITES_MANAGE);

export const canManageChannels = (space: Space) =>
  can(space, Permission.CHANNELS_MANAGE);

export const canManageMembers = (space: Space) =>
  can(space, Permission.MEMBERS_MANAGE);

export const canMentionEntireChannel = (space: Space) =>
  can(space, Permission.MESSAGES_NOTIFY_ENTIRE_CHANNEL);

// Deleting someone else's message; your own is always yours to delete.
export const canDeleteAnyMessage = (space: Space) =>
  can(space, Permission.MESSAGES_MODERATE);

export const canDeleteSpace = (space: Space) =>
  can(space, Permission.SPACE_DELETE);

// Posting in a channel: anyone who can read it, except an announcement
// channel, where it takes manage_channels (bots don't use this app).
export function canPost(
  space: Space | undefined,
  channel: Channel | undefined,
): boolean {
  if (channel?.postPolicy !== ChannelPostPolicy.ADMINS) return true;
  return can(space, Permission.CHANNELS_MANAGE);
}

// Starting a thread: where the reader may post, never in an announcement
// channel, which has no threads.
export function canStartThreads(
  space: Space | undefined,
  channel: Channel | undefined,
): boolean {
  return (
    canPost(space, channel) && channel?.postPolicy !== ChannelPostPolicy.ADMINS
  );
}

// Reporting a message to the space's moderators: anyone who reads the
// channel, for someone else's message in a space's channel or thread.
// Never a direct message (no space), a deleted message or placeholder, or
// a system row other than a poll or an event's card. The server holds the
// same rule (internal/chat/reports.go).
export function canReportMessage(
  message: Message,
  me: { id: string } | null | undefined,
  channel: Pick<Channel, "spaceId"> | undefined,
): boolean {
  if (!me || !channel?.spaceId || message.deleted) return false;
  const kind = message.event?.kind.case;
  if (message.event && kind !== "poll" && kind !== "scheduledEvent")
    return false;
  return message.author?.id !== me.id;
}

const rank: Record<SpaceRole, number> = {
  [SpaceRole.UNSPECIFIED]: 0,
  [SpaceRole.MEMBER]: 1,
  [SpaceRole.ADMIN]: 2,
  [SpaceRole.OWNER]: 3,
};

export function atLeast(role: SpaceRole, min: SpaceRole): boolean {
  return rank[role] >= rank[min];
}

export function roleLabel(role: SpaceRole): string {
  switch (role) {
    case SpaceRole.OWNER:
      return "owner";
    case SpaceRole.ADMIN:
      return "admin";
    default:
      return "member";
  }
}

// Mirror of the server's hierarchy rule: never the owner; the owner and
// instance admins may act on anyone else; others only on lower roles.
export function canActOn(
  space: Space,
  viewerIsInstanceAdmin: boolean,
  targetRole: SpaceRole,
): boolean {
  if (!canManageMembers(space)) return false;
  if (targetRole === SpaceRole.OWNER) return false;
  if (space.myRole === SpaceRole.OWNER || viewerIsInstanceAdmin) return true;
  return rank[space.myRole] > rank[targetRole];
}
