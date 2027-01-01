import { canDeleteAnyMessage } from "@stoop/core/permissions";
import type { LinkedMessage } from "@stoop/core/shareLinks";
import type { ChannelKind } from "@stoop/gen/stoop/chat/v1/channel_pb";
import type { Message } from "@stoop/gen/stoop/chat/v1/message_pb";
import type { Space } from "@stoop/gen/stoop/chat/v1/space_pb";
import { createContext, useMemo } from "react";

// What the screen showing the messages knows that their links' cards
// need: the server and its origins (api/instance useServerStatus), to
// tell a link to one of its messages (LinkedMessages) from any other
// (LinkPreviews), as web does; whether the reader moderates the space,
// who with the author may take a card off (DeleteMessage's rule, as on
// web); how to, by the card's links; how to go to a linked message, its
// channel's kind given; and where to say that a card's link wouldn't
// open. Without it every preview shows, no linked message does, none has
// a ×, and a link that won't open says nothing.
export type LinkPreviewActions = {
  serverId: string;
  origins: string[];
  canModerate: boolean;
  dismiss: (message: Message, urls: string[]) => void;
  openMessage: (target: LinkedMessage, kind: ChannelKind) => void;
  openFailed: () => void;
};

export const LinkPreviewsContext = createContext<LinkPreviewActions | null>(null);

export function useLinkPreviewActions({
  serverId,
  origins,
  space,
  dismiss,
  openMessage,
  openFailed,
}: Omit<LinkPreviewActions, "canModerate"> & { space: Space | undefined }): LinkPreviewActions {
  const canModerate = !!space && canDeleteAnyMessage(space);
  return useMemo(
    () => ({ serverId, origins, canModerate, dismiss, openMessage, openFailed }),
    [serverId, origins, canModerate, dismiss, openMessage, openFailed],
  );
}
