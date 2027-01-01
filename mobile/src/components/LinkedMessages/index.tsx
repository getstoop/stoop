import type { LinkedMessageCard } from "@stoop/core/linkedMessages";
import type { Message } from "@stoop/gen/stoop/chat/v1/message_pb";
import { useContext } from "react";
import { View } from "react-native";
import { LinkPreviewsContext } from "../LinkPreviews/context";
import Card from "./Card";

// The cards for a message's links to messages on this server, over its
// other links' (LinkPreviews), as web's LinkedMessages: `cards`, which
// the row works out (core/linkedMessages linkedMessageCards). The
// author, or whoever moderates the space, gets a × on each, which
// dismisses every link to that message.
// docs/architecture/messaging.md → Links to messages.
export default function LinkedMessages({
  message,
  cards,
  myUserId,
  origin,
  token,
  onLongPress,
}: {
  message: Message;
  cards: LinkedMessageCard[];
  myUserId: string;
  origin: string;
  token: string;
  onLongPress?: () => void;
}) {
  const actions = useContext(LinkPreviewsContext);
  if (!actions || cards.length === 0) return null;
  const mayDismiss = message.author?.id === myUserId || actions.canModerate;
  return (
    <View>
      {cards.map(({ target, hrefs }) => (
        <Card
          key={target.messageId}
          target={target}
          serverId={actions.serverId}
          origin={origin}
          token={token}
          onOpen={actions.openMessage}
          onLongPress={onLongPress}
          onDismiss={mayDismiss ? () => actions.dismiss(message, hrefs) : undefined}
        />
      ))}
    </View>
  );
}
