import type { LinkedMessage } from "@stoop/core/shareLinks";
import type { ChannelKind } from "@stoop/gen/stoop/chat/v1/channel_pb";
import { createContext } from "react";

// What the screen showing the messages knows that lets a bare link to
// one on its server read as that message (useMessageLinks): the server
// and its origins (api/instance useServerStatus), and how to go to it,
// its channel's kind given. Without `openMessage` the words are not a
// link, and a tap on them is the row's. Without any of it a link reads
// as its address.
export type MessageLinkSource = {
  serverId: string;
  origins: string[];
  openMessage?: (target: LinkedMessage, kind: ChannelKind) => void;
};

export const MessageLinksContext = createContext<MessageLinkSource | null>(null);
