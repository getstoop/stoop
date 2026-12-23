import { isBot } from "../../core/identity";
import { memberName } from "../../core/members";
import { roleLabel } from "../../core/permissions";
import { presenceClass, presenceLabel } from "../../core/presence";
import type { Member } from "../../gen/stoop/chat/v1/member_pb";
import { SpaceRole } from "../../gen/stoop/chat/v1/space_pb";
import { Avatar } from "../Avatar";
import { BotMark } from "../BotMark";

export function MemberRow({
  member,
  location,
  online,
  dnd,
  mobile,
  onOpen,
}: {
  member: Member;
  location?: string;
  online: boolean;
  dnd?: boolean;
  mobile?: boolean;
  onOpen: (anchor: DOMRect) => void;
}) {
  // A bot has no presence, so it is neither online nor dimmed as offline.
  const bot = isBot(member.kind);
  return (
    <li>
      <button
        type="button"
        className={`option member-row ${bot ? "bot" : online ? "online" : "offline"}`}
        onClick={(e) => onOpen(e.currentTarget.getBoundingClientRect())}
      >
        <Avatar
          name={memberName(member)}
          fileId={member.avatarFileId}
          kind={member.kind}
          size="small"
        >
          {!bot && (
            <span
              className={`online-dot ${presenceClass(online, dnd, mobile)}`}
              role="img"
              aria-label={presenceLabel(online, dnd, mobile)}
            />
          )}
        </Avatar>
        <span className="member-name">
          {memberName(member)}
          {location && <span className="member-location">{location}</span>}
        </span>
        <BotMark kind={member.kind} />
        {member.role !== SpaceRole.MEMBER && !bot && (
          <span className="badge">{roleLabel(member.role)}</span>
        )}
      </button>
    </li>
  );
}
