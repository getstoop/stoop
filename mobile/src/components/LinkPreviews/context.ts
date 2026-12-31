import { canDeleteAnyMessage } from "@stoop/core/permissions";
import type { Message } from "@stoop/gen/stoop/chat/v1/message_pb";
import type { Space } from "@stoop/gen/stoop/chat/v1/space_pb";
import { createContext, useMemo } from "react";

// What the screen showing the messages knows that their cards need: the
// server's origins (api/instance useServerStatus), to leave out a link to
// one of its messages as web does; whether the reader moderates the
// space, who with the author may take a card off (DeleteMessage's rule,
// as on web); how to; and where to say that a card's link wouldn't open.
// Without it every card shows, none has a ×, and a link that won't open
// says nothing.
export type LinkPreviewActions = {
  origins: string[];
  canModerate: boolean;
  dismiss: (message: Message, url: string) => void;
  openFailed: () => void;
};

export const LinkPreviewsContext = createContext<LinkPreviewActions | null>(null);

export function useLinkPreviewActions(
  origins: string[],
  space: Space | undefined,
  dismiss: (message: Message, url: string) => void,
  openFailed: () => void,
): LinkPreviewActions {
  const canModerate = !!space && canDeleteAnyMessage(space);
  return useMemo(
    () => ({ origins, canModerate, dismiss, openFailed }),
    [origins, canModerate, dismiss, openFailed],
  );
}
