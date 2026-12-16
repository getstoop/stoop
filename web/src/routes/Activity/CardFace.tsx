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
  const newest = card.items[0];
  const dm = isDM ? dms?.find((d) => d.channel?.id === card.channelId) : null;
  const actor = newest?.actor;
  const who = personName(actor) || "Someone";

  let title = who;
  let face = (
    <Avatar
      name={who}
      fileId={actor?.avatarFileId ?? ""}
      kind={actor?.kind}
      size="medium"
    />
  );
  // A thread is named by its root; a DM by who it is with, like its row
  // in the Direct messages list.
  if (card.kind === ActivityCardKind.THREAD) title = card.rootPreview;
  if (dm) {
    title = dmTitle(dm, me?.id);
    face = (
      <AvatarStack people={dmFaces(dm, me?.id)} name={title} size="medium" />
    );
  }
  // Who said the line, where more than one person could have: a thread,
  // a group conversation.
  const sayer =
    card.kind === ActivityCardKind.THREAD || (dm && dmIsGroup(dm)) ? who : "";
  const when = card.latestAt ? timestampDate(card.latestAt) : undefined;

  return (
    <>
      <span className="activity-avatar">
        {face}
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
        {sayer && <span className="muted">{sayer}: </span>}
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
