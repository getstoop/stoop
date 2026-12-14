import type { Channel } from "../gen/stoop/chat/v1/channel_pb";

// A channel's name in a sentence: "#general", and the bare name for a
// private channel, whose lock has no place in text.
export const channelNameText = (channel: Pick<Channel, "name" | "private">) =>
  channel.private ? channel.name : `#${channel.name}`;
