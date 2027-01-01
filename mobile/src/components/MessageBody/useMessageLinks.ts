import { type LinkedMessage, linkedMessage } from "@stoop/core/shareLinks";
import type { ChannelKind } from "@stoop/gen/stoop/chat/v1/channel_pb";
import { useContext, useMemo } from "react";
import { authorName } from "../../api/authors";
import { useLinkedMessages } from "../../linkedMessages/LinkedMessagesProvider";
import { LinkPreviewsContext } from "../LinkPreviews/context";
import { bareLinksIn, type Line } from "./lines";

// A bare link to a message on this server: who said it and where, as the
// link reads, and what opens it.
export type MessageLink = { words: string; target: LinkedMessage; kind: ChannelKind };

// By the link's address.
export type MessageLinks = ReadonlyMap<string, MessageLink>;

const NONE: MessageLinks = new Map();
const NO_ORIGINS: string[] = [];

// The bare links in a paragraph that read as the message they lead to,
// as web's MessageLink: those whose message gets a card, once it has
// loaded, from the copies the cards show (useLinkedMessages), a dismissed
// card's too. Any other reads as its address.
export function useMessageLinks(lines: Line[]): MessageLinks {
  const actions = useContext(LinkPreviewsContext);
  const origins = actions?.origins ?? NO_ORIGINS;
  const links = useMemo(
    () =>
      bareLinksIn(lines).flatMap((href) => {
        const target = linkedMessage(href, origins);
        return target ? [{ href, target }] : [];
      }),
    [lines, origins],
  );
  const targets = useMemo(() => links.map((link) => link.target), [links]);
  const linked = useLinkedMessages(actions?.serverId ?? "", targets);
  return useMemo(() => {
    const found = links.flatMap(({ href, target }, index): [string, MessageLink][] => {
      const each = linked[index];
      if (!each) return [];
      const words = `${authorName(each.message.author)} in #${each.channel.name}`;
      return [[href, { words, target, kind: each.channel.kind }]];
    });
    return found.length > 0 ? new Map(found) : NONE;
  }, [links, linked]);
}
