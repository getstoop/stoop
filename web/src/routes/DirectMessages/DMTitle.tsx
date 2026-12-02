import { useDirectMessages } from "../../api/dms";
import { useMe } from "../../api/queries";
import { AvatarStack } from "../../components/AvatarStack";
import { DeletedMark } from "../../components/DeletedMark";
import { Tooltip } from "../../components/Tooltip";
import {
  dmFaces,
  dmIsGroup,
  dmIsNotes,
  dmOther,
  dmPeople,
  dmTitle,
} from "../../core/dms";
import { presenceClass, presenceLabel } from "../../core/presence";
import { useConnectionStore } from "../../stores/connection";

// The channel header for a DM: the other person with their presence, or a
// group's faces and how many people are in it. A group has no name of its
// own, so the title is made from who is in it (api/dms.ts → dmTitle).
// The reader's own notes are their face, their own presence and their
// name, without the handle: "(you)" has said who it is.
export function DMTitle({ channelId }: { channelId: string }) {
  const { data: dms } = useDirectMessages();
  const { data: me } = useMe();
  const dm = dms?.find((d) => d.channel?.id === channelId);
  const group = !!dm && dmIsGroup(dm);
  const other = dm && !group ? dmOther(dm, me?.id) : undefined;
  const otherId = other?.id ?? "";
  const isOnline = useConnectionStore(
    (s) => otherId !== "" && s.online.has(otherId),
  );
  const dnd = useConnectionStore((s) => s.dnd[otherId]);
  const mobile = useConnectionStore((s) => s.mobile[otherId]);
  if (!dm) return <span className="channel-hash">…</span>;
  const title = dmTitle(dm, me?.id);
  return (
    // A group's title stops at "and 4 others": resting on it names
    // everyone, in the words the list row's tooltip uses.
    <Tooltip text={group ? dmPeople(dm, me?.id) : undefined} side="bottom">
      <span className="dm-title">
        <AvatarStack people={dmFaces(dm, me?.id)} name={title} size="small">
          {other && (
            <span
              className={`online-dot ${presenceClass(isOnline, dnd, mobile)}`}
              role="img"
              aria-label={presenceLabel(isOnline, dnd, mobile)}
            />
          )}
        </AvatarStack>
        <span className="channel-title">{title}</span>
        {other && <DeletedMark deleted={other.deleted} />}
        {group ? (
          <span className="muted dm-handle">
            {dm.participants.length} people
          </span>
        ) : (
          other &&
          !dmIsNotes(dm) && (
            <span className="muted dm-handle">@{other.username}</span>
          )
        )}
      </span>
    </Tooltip>
  );
}
