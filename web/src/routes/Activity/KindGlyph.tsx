import {
  ChatBubbleIcon,
  MessagesIcon,
  ReplyIcon,
} from "../../components/Icons";
import {
  type ActivityCard,
  ActivityCardKind,
  type ActivityItem,
  ActivityKind,
} from "../../gen/stoop/chat/v1/activity_pb";

// The kind, as a mark on the face's corner: the messages mark for a
// conversation, a bubble for a thread, an arrow for a reply, @ for a
// mention.
export function KindGlyph({
  card,
  item = card.items[0],
}: {
  card: ActivityCard;
  item?: ActivityItem;
}) {
  const [label, glyph] = (() => {
    if (card.kind === ActivityCardKind.DM) {
      return ["Direct message", <MessagesIcon key="d" />];
    }
    if (card.kind === ActivityCardKind.THREAD) {
      return ["Thread reply", <ChatBubbleIcon key="t" />];
    }
    if (item?.kind === ActivityKind.REPLY) {
      return ["Reply", <ReplyIcon key="r" />];
    }
    return ["Mention", "@"];
  })();
  return (
    <span className="activity-kind" title={label}>
      {glyph}
      <span className="visually-hidden">{label}</span>
    </span>
  );
}
