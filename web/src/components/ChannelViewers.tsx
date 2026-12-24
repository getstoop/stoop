import type { CSSProperties } from "react";
import { useMembers } from "../api/queries";
import { memberName } from "../core/members";
import type { Member } from "../gen/stoop/chat/v1/member_pb";
import { useChannelViews } from "../stores/channelViews";
import { useConnectionStore } from "../stores/connection";
import { imageStyle, initials } from "./Avatar";

export function useViewers(spaceId: string, channelId?: string) {
  const { data } = useMembers(spaceId);
  const views = useChannelViews((s) => s.byUser);
  return (
    data?.filter(
      (m) =>
        channelId &&
        views[m.userId]?.spaceId === spaceId &&
        views[m.userId]?.channelId === channelId,
    ) ?? []
  );
}

export function viewerColor(id: string) {
  let hash = 0;
  for (const c of id) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
  return `hsl(${hash % 360} 85% 73%)`;
}

export function Viewers({
  people,
  header = false,
}: {
  people: Member[];
  header?: boolean;
}) {
  const me = useConnectionStore((s) => s.userId);
  const others = people.filter((m) => m.userId !== me);
  const visible = header
    ? others.concat(people.filter((m) => m.userId === me))
    : others;
  if (!visible.length) return null;
  const names = visible.map((m) => (m.userId === me ? "You" : memberName(m)));
  const label =
    visible[0].userId === me
      ? "You are here"
      : names.length === 1
        ? `${names[0]} is here`
        : `${names.join(", ")} are here`;
  const count = header ? 3 : 2;
  return (
    <span
      className={header ? "app-here" : "channel-here"}
      title={label}
      role="img"
      aria-label={label}
    >
      <span className="viewer-stack">
        {visible.slice(0, count).map((m) => (
          <span
            key={m.userId}
            className="viewer-face"
            style={
              {
                "--viewer": viewerColor(m.userId),
                ...(m.avatarFileId ? imageStyle(m.avatarFileId) : {}),
              } as CSSProperties
            }
          >
            {m.avatarFileId ? null : initials(memberName(m))}
          </span>
        ))}
        {visible.length > count && (
          <span className="viewer-face more">+{visible.length - count}</span>
        )}
      </span>
      {header && (
        <span className="viewer-caption">
          {others.length === 1
            ? `${memberName(others[0])} is here`
            : `${visible.length} here`}
        </span>
      )}
    </span>
  );
}

export function ChannelViewers({
  spaceId,
  channelId,
}: {
  spaceId: string;
  channelId?: string;
}) {
  return <Viewers people={useViewers(spaceId, channelId)} />;
}
