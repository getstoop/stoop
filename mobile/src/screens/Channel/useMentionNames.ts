import { type ChannelHeader, headerMentionNames } from "@stoop/core/channelHeader";
import { type MentionNames, NO_CHANNELS, NO_GROUPS, NO_MEMBERS } from "@stoop/core/mentions";
import { canMentionEntireChannel } from "@stoop/core/permissions";
import { useMemo } from "react";

// Who and what the channel's composer may name, whether @channel and
// @here are the reader's to use there, and who the reader is ("" before
// the header loads), whose own mentions the field rings.
export type ComposerMentions = MentionNames & { channelAndHere: boolean; myUserId: string };

const NO_NAMES: ComposerMentions = {
  members: NO_MEMBERS,
  groups: NO_GROUPS,
  channels: NO_CHANNELS,
  channelAndHere: false,
  myUserId: "",
};

// From the header the channel and thread screens share; nobody before it
// loads. A direct message has no space to grant @channel and @here, as on
// web.
export function useMentionNames(header: ChannelHeader | null): ComposerMentions {
  return useMemo(
    () =>
      header
        ? {
            ...headerMentionNames(header),
            channelAndHere: !!header.space && canMentionEntireChannel(header.space),
            myUserId: header.myUserId,
          }
        : NO_NAMES,
    [header],
  );
}
