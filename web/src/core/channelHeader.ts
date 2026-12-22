import { type Channel, ChannelKind } from "../gen/stoop/chat/v1/channel_pb";
import type { DirectMessage } from "../gen/stoop/chat/v1/chat_pb";
import type { Group } from "../gen/stoop/chat/v1/group_pb";
import type { Member } from "../gen/stoop/chat/v1/member_pb";
import type { Space } from "../gen/stoop/chat/v1/space_pb";
import type { ServerEvent } from "../gen/stoop/realtime/v1/realtime_pb";
import { dmIsGroup, dmIsNotes, dmTitle } from "./dms";
import {
  type MentionChannels,
  type MentionNames,
  mentionGroups,
  mentionMembers,
  NO_CHANNELS,
  withLinkableChannel,
  withoutChannel,
} from "./mentions";

// The header a channel screen shows beside its messages, and what a
// realtime event does to it. The mobile app's channel screen holds one
// over its channel log (core/channelLog); web reads the same facts from
// its query cache.

// The channel and its space for the title, how many can read it (the
// space's members, or a private channel's), who is reading, and the
// space's channels a channel link in a message may open
// (linkableChannels), kept current by the channel events. A private
// channel's links open nothing, as on web: its reader checks
// channel.private. And who a mention may name there: the people who can
// read it (the space's members, or a private channel's), and the space's
// groups (none in a private channel), loaded again when they change.
// And the space's voice rooms, which an event's card names its room by,
// kept current by the same channel events.
//
// A direct message has no space: `space` is unset and `dm` holds the
// conversation, whose participants are who can read it and who a mention
// may name. It has no groups and no channels to link.
export type ChannelHeader = {
  space: Space | undefined;
  dm?: DirectMessage;
  channel: Channel;
  memberCount: number;
  myUserId: string;
  channels: MentionChannels;
  // The space's voice rooms the reader can see, by ID: what an event's
  // card names its room by and joins. None in a conversation, and none
  // while voice is off, when the server lists none.
  rooms: VoiceRooms;
  members: Member[];
  groups: Group[];
};

export type VoiceRooms = ReadonlyMap<string, Channel>;
export const NO_ROOMS: VoiceRooms = new Map();

export const voiceRooms = (channels: Channel[]): VoiceRooms =>
  new Map(
    channels
      .filter((channel) => channel.kind === ChannelKind.VOICE)
      .map((channel) => [channel.id, channel]),
  );

// Who and what a handle typed in the channel names: groups and channel
// links only in a public channel, as the server keeps them.
export function headerMentionNames(header: ChannelHeader): MentionNames {
  const closed = header.channel.private;
  return {
    members: mentionMembers(header.members),
    groups: mentionGroups(closed ? [] : header.groups),
    channels: closed ? NO_CHANNELS : header.channels,
  };
}

// What the channel is called where a sentence names it ("Message …",
// "Also send to …"): #name, a voice room's bare name, or a
// conversation's title.
export function headerPlace(header: ChannelHeader): string {
  if (header.dm) return dmTitle(header.dm, header.myUserId);
  return header.channel.kind === ChannelKind.VOICE
    ? header.channel.name
    : `#${header.channel.name}`;
}

// The line at the top of a channel's history, once nothing older is left.
export function headerBeginning(header: ChannelHeader): string {
  const { dm } = header;
  if (!dm) return `This is the beginning of ${headerPlace(header)}.`;
  if (dmIsNotes(dm))
    return "This is the beginning of your notes. Nobody else is in this conversation.";
  return dmIsGroup(dm)
    ? "This is the beginning of this conversation."
    : `This is the beginning of your conversation with ${dmTitle(dm, header.myUserId)}.`;
}

// Whether an event means the reader can no longer see the channel: it, or
// its space, was deleted, or they were taken out of either.
export function losesChannel(
  event: ServerEvent,
  spaceId: string,
  channelId: string,
  myUserId: string,
): boolean {
  const payload = event.payload;
  switch (payload.case) {
    case "channelDeleted":
      return payload.value.channelId === channelId;
    case "spaceDeleted":
      return payload.value.spaceId === spaceId;
    case "memberRemoved":
      return (
        payload.value.spaceId === spaceId && payload.value.userId === myUserId
      );
    case "channelMemberLeft":
      return (
        payload.value.channelId === channelId &&
        payload.value.userId === myUserId
      );
    default:
      return false;
  }
}

// Whether an event changes who a mention may name in the channel: someone
// joining, leaving or renamed in its space, someone joining or leaving it
// when it is private (`closed`; taken as so before the header says), or
// the space's groups changing. The events say who, not what changed, so
// the header is loaded again for it.
export function changesMentionNames(
  event: ServerEvent,
  spaceId: string,
  channelId: string,
  closed: boolean,
): boolean {
  const payload = event.payload;
  switch (payload.case) {
    case "memberJoined":
    case "memberUpdated":
    case "memberRemoved":
    case "groupsChanged":
      return payload.value.spaceId === spaceId;
    case "channelMemberJoined":
    case "channelMemberLeft":
      return closed && payload.value.channelId === channelId;
    default:
      return false;
  }
}

// The header after a live event: a rename of the channel or its space, a
// channel in the space made, changed or deleted, a member coming or going, the reader's own role changing, or their mute
// of the channel or their read marker in it (from another device too). The same
// object when the event is about something else. A count is applied only as the event arrives; a header
// fetched afterwards has counted the member already, so it replaces this
// one rather than being patched.
export function withHeaderEvent(
  header: ChannelHeader,
  event: ServerEvent,
): ChannelHeader {
  const { space, channel } = header;
  // A direct message's events carry no space, so none matches one.
  const spaceId = space?.id ?? NO_SPACE;
  const payload = event.payload;
  switch (payload.case) {
    case "channelCreated":
      if (payload.value.spaceId !== spaceId) return header;
      return withRooms(
        withChannels(
          header,
          withLinkableChannel(header.channels, payload.value),
        ),
        withRoom(header.rooms, payload.value),
      );
    case "channelDeleted":
      if (payload.value.spaceId !== spaceId) return header;
      return withRooms(
        withChannels(
          header,
          withoutChannel(header.channels, payload.value.channelId),
        ),
        withoutRoom(header.rooms, payload.value.channelId),
      );
    case "channelUpdated": {
      const updated = payload.value;
      const linked =
        updated.spaceId === spaceId
          ? withRooms(
              withChannels(
                header,
                withLinkableChannel(header.channels, updated),
              ),
              withRoom(header.rooms, updated),
            )
          : header;
      if (updated.id !== channel.id) return linked;
      const { name, private: closed, topic, postPolicy } = updated;
      return {
        ...linked,
        channel: { ...channel, name, private: closed, topic, postPolicy },
      };
    }
    case "spaceUpdated": {
      const updated = payload.value.space;
      if (!space || !updated || updated.id !== space.id) return header;
      // A broadcast space carries nobody's role or permissions, nor
      // their mute of it (realtime.proto SpaceUpdated), so the held
      // ones stay.
      return {
        ...header,
        space: {
          ...updated,
          myRole: space.myRole,
          myPermissions: space.myPermissions,
          muted: space.muted,
        },
      };
    }
    case "memberRoleChanged":
      // The event says the new role, not what it permits: the screen asks
      // for the header again for that (useChannelLog).
      if (
        !space ||
        payload.value.spaceId !== space.id ||
        payload.value.userId !== header.myUserId
      )
        return header;
      return { ...header, space: { ...space, myRole: payload.value.role } };
    // The reader's own mute of the space, from another device: a muted
    // space mutes its channels.
    case "spaceMuted":
      if (
        !space ||
        payload.value.spaceId !== space.id ||
        payload.value.muted === space.muted
      )
        return header;
      return { ...header, space: { ...space, muted: payload.value.muted } };
    case "channelMuted":
      if (
        payload.value.channelId !== channel.id ||
        payload.value.muted === channel.muted
      )
        return header;
      return {
        ...header,
        channel: { ...channel, muted: payload.value.muted },
      };
    // The reader's marker moved, by this device or another. It only moves
    // forward, whatever order the events come in.
    case "channelRead":
      if (
        payload.value.channelId !== channel.id ||
        payload.value.lastReadMessageId <= channel.lastReadMessageId
      )
        return header;
      return {
        ...header,
        channel: {
          ...channel,
          lastReadMessageId: payload.value.lastReadMessageId,
        },
      };
    case "memberJoined":
    case "memberRemoved":
      // A private channel's members join and leave it on their own.
      if (channel.private || payload.value.spaceId !== spaceId) return header;
      return withMemberCount(header, payload.case === "memberJoined" ? 1 : -1);
    case "channelMemberJoined":
    case "channelMemberLeft":
      if (!channel.private || payload.value.channelId !== channel.id)
        return header;
      return withMemberCount(
        header,
        payload.case === "channelMemberJoined" ? 1 : -1,
      );
    default:
      return header;
  }
}

// Never a space's ID: what a direct message's header matches events with.
const NO_SPACE = "\u0000";

function withChannels(header: ChannelHeader, channels: MentionChannels) {
  return channels === header.channels ? header : { ...header, channels };
}

function withRooms(header: ChannelHeader, rooms: VoiceRooms) {
  return rooms === header.rooms ? header : { ...header, rooms };
}

// The rooms after a channel was made or changed: a voice room in, kept
// current; anything else leaves them as they are.
function withRoom(rooms: VoiceRooms, channel: Channel): VoiceRooms {
  if (channel.kind !== ChannelKind.VOICE) return rooms;
  return new Map(rooms).set(channel.id, channel);
}

function withoutRoom(rooms: VoiceRooms, channelId: string): VoiceRooms {
  if (!rooms.has(channelId)) return rooms;
  const out = new Map(rooms);
  out.delete(channelId);
  return out;
}

function withMemberCount(header: ChannelHeader, change: number) {
  return { ...header, memberCount: Math.max(0, header.memberCount + change) };
}
