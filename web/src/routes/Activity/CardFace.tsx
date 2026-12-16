import { timestampDate } from "@bufbuild/protobuf/wkt";
import type { ReactNode } from "react";
import { useDirectMessages } from "../../api/dms";
import { useChannels, useMe, useSpaces } from "../../api/queries";
import { Avatar } from "../../components/Avatar";
import { AvatarStack } from "../../components/AvatarStack";
import { ChannelName } from "../../components/ChannelName";
import { DeletedMark } from "../../components/DeletedMark";
import { activityTime } from "../../core/activity";
import { fullDateTime } from "../../core/dates";
import { dmFaces, dmIsGroup, dmTitle, personName } from "../../core/dms";
import {
  type ActivityCard,
  ActivityCardKind,
} from "../../gen/stoop/chat/v1/activity_pb";
import { ItemText } from "./ItemText";
import { KindGlyph } from "./KindGlyph";

// What every card shows, a link's or a stack's: the face with its kind
// glyph, the title and the time, the place and a chip, then the newest
// line. Spans only, so it sits inside a link or a button.
export function CardFace({
  card,
  chip,
  lineClass = "",
}: {
  card: ActivityCard;
  chip?: ReactNode;
  lineClass?: string;
}) {
  const { data: me } = useMe();
  const isDM = card.kind === ActivityCardKind.DM;
  const { data: dms } = useDirectMessages(isDM);
  const dm = isDM ? dms?.find((d) => d.channel?.id === card.channelId) : null;
  const newest = card.items[0];
  const actor = newest?.actor;
  const who = personName(actor) || "Someone";
  // A thread is named by its root; a conversation by who it is with, like
  // its row in Direct messages; a mention card by who mentioned. A thread
  // and a group conversation say who said the line.
  const thread = card.kind === ActivityCardKind.THREAD;
  const title = thread ? card.rootPreview : dm ? dmTitle(dm, me?.id) : who;
  const sayer = thread || (dm && dmIsGroup(dm));
  const when = card.latestAt ? timestampDate(card.latestAt) : undefined;

  return (
    <>
      <span className="activity-avatar">
        {dm ? (
          <AvatarStack
            people={dmFaces(dm, me?.id)}
            name={title}
            size="medium"
          />
        ) : (
          <Avatar
            name={who}
            fileId={actor?.avatarFileId ?? ""}
            kind={actor?.kind}
            size="medium"
          />
        )}
        <KindGlyph card={card} />
      </span>
      <span className="activity-card-title">
        {title}
        {card.kind === ActivityCardKind.MENTIONS && (
          <DeletedMark deleted={actor?.deleted} />
        )}
      </span>
      <span
        className="muted small activity-time"
        title={when ? fullDateTime(when) : ""}
      >
        {when ? activityTime(when, true) : ""}
      </span>
      <span className="muted activity-place">
        {isDM ? "Direct message" : <Place card={card} />}
      </span>
      <span className="activity-chip-slot">{chip}</span>
      <span className={`activity-line ${lineClass}`.trim()}>
        {sayer && <span className="muted">{who}: </span>}
        {newest && <ItemText item={newest} />}
      </span>
    </>
  );
}

// A channel and, where there is more than one space, its space.
function Place({ card }: { card: ActivityCard }) {
  const { data: spaces } = useSpaces();
  const { data: channels } = useChannels(card.spaceId);
  const space = spaces?.find((s) => s.id === card.spaceId);
  const channel = channels?.find((c) => c.id === card.channelId);
  return (
    <>
      {channel ? <ChannelName channel={channel} /> : "…"}
      {space && (spaces?.length ?? 0) > 1 && ` · ${space.name}`}
    </>
  );
}
