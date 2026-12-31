import { timestampDate } from "@bufbuild/protobuf/wkt";
import { Link } from "@tanstack/react-router";
import { useCustomEmojiSet } from "../../api/customEmoji";
import { useDirectMessages } from "../../api/dms";
import { useMe } from "../../api/queries";
import { Avatar } from "../../components/Avatar";
import { SmileIcon } from "../../components/Icons";
import { ReactionEmoji } from "../../components/ReactionEmoji";
import { activityTime } from "../../core/activity";
import { shownReactions } from "../../core/customEmoji";
import { fullDateTime } from "../../core/dates";
import { dmTitle, personName } from "../../core/dms";
import { reactionChips, reactorsLine } from "../../core/reactionCards";
import type { ReactionCard as Card } from "../../gen/stoop/chat/v1/activity_pb";
import { Place } from "./Place";
import { reactionTarget } from "./reactions";

// One of the reader's messages that others reacted to: the newest
// reactor's face, who reacted and when, the place, the emoji with their
// counts, then the message. It opens at the message, as a mention card
// does, and reads nothing.
export function ReactionCard({
  card,
  open,
  onOpen,
}: {
  card: Card;
  open: boolean;
  onOpen: () => void;
}) {
  const customEmoji = useCustomEmojiSet();
  const { shown, more } = reactionChips(
    shownReactions(card.reactions, customEmoji.index),
  );
  const face = card.reactors[0];
  const when = card.latestAt ? timestampDate(card.latestAt) : undefined;
  const who = reactorsLine(card.reactors, card.reactorCount);

  return (
    <Link
      {...reactionTarget(card)}
      className={`activity-card activity-reaction read ${open ? "open" : ""}`}
      aria-current={open ? "true" : undefined}
      onClick={onOpen}
    >
      <span className="activity-avatar">
        <Avatar
          name={personName(face) || "Someone"}
          fileId={face?.avatarFileId ?? ""}
          kind={face?.kind}
          size="medium"
        />
        <span className="activity-kind" title="Reaction">
          <SmileIcon />
          <span className="visually-hidden">Reaction</span>
        </span>
      </span>
      <span className="activity-card-title activity-reaction-who">
        <span className="activity-reaction-names">{who.names}</span>
        {who.others && <span>{who.others}</span>}
      </span>
      <span
        className="muted small activity-time"
        title={when ? fullDateTime(when) : ""}
      >
        {when ? activityTime(when, true) : ""}
      </span>
      <span className="muted activity-place">
        {card.spaceId ? (
          <Place spaceId={card.spaceId} channelId={card.channelId} />
        ) : (
          <DirectMessage channelId={card.channelId} />
        )}
      </span>
      <span className="activity-reaction-chips">
        {shown.map((reaction) => (
          <span key={reaction.emoji} className="activity-reaction-chip">
            <span className="reaction-emoji">
              <ReactionEmoji
                emoji={reaction.emoji}
                customEmoji={customEmoji}
                named
              />
            </span>
            <span className="muted">{reaction.userIds.length}</span>
          </span>
        ))}
        {more > 0 && (
          <span className="activity-reaction-chip more">+{more}</span>
        )}
      </span>
      <span className="activity-reaction-quote">{card.preview}</span>
    </Link>
  );
}

// A conversation's place: "Direct message" and who it is with, as its
// row in Direct messages is titled.
function DirectMessage({ channelId }: { channelId: string }) {
  const { data: me } = useMe();
  const { data: dms } = useDirectMessages();
  const dm = dms?.find((d) => d.channel?.id === channelId);
  return <>Direct message{dm && ` · ${dmTitle(dm, me?.id)}`}</>;
}
