import { useRef, useState } from "react";
import { useMembers } from "../../api/queries";
import { isBot } from "../../core/identity";
import { MEMBER_GROUP_LABELS, splitMembers } from "../../core/members";
import { useChannelViews } from "../../stores/channelViews";
import { useConnectionStore } from "../../stores/connection";
import { SearchIcon } from "../Icons";
import { Input } from "../Input";
import { UserCard } from "../UserCard";
import { MemberGroup } from "./MemberGroup";
import { MemberRow } from "./MemberRow";
import { COLLAPSE_OFFLINE_ABOVE, headingText } from "./statusGroups";

// Members of the current space in online and offline groups, narrowed by
// the search field. Clicking a member opens the same profile card as
// clicking their name in chat.
export function MembersPanel({
  spaceId,
  locations,
}: {
  spaceId: string;
  locations?: Map<string, string>;
}) {
  const views = useChannelViews((s) => s.byUser);
  const me = useConnectionStore((s) => s.userId);
  const { data: members } = useMembers(spaceId);
  const online = useConnectionStore((s) => s.online);
  const dnd = useConnectionStore((s) => s.dnd);
  const mobile = useConnectionStore((s) => s.mobile);
  const [query, setQuery] = useState("");
  // The panel keeps the height it had when the search began, so the
  // field does not move as the results narrow.
  const panel = useRef<HTMLElement>(null);
  const [lockedHeight, setLockedHeight] = useState<number | null>(null);
  const search = (next: string) => {
    if (next === "") setLockedHeight(null);
    else if (query === "") setLockedHeight(panel.current?.offsetHeight ?? null);
    setQuery(next);
  };
  const [onlineOpen, setOnlineOpen] = useState(true);
  const [offlineOpen, setOfflineOpen] = useState<boolean | null>(null);
  const [botsOpen, setBotsOpen] = useState(true);
  const [card, setCard] = useState<{ userId: string; anchor: DOMRect } | null>(
    null,
  );

  const all = members ?? [];
  const people = all.filter((m) => !isBot(m.kind));
  const searching = query.trim() !== "";
  const groups = splitMembers(all, online, query);
  const onlineCount = people.filter((m) => online.has(m.userId)).length;
  const shownCount =
    groups.online.length + groups.offline.length + groups.bots.length;
  // A search looks through folded groups too.
  const showOffline =
    searching || (offlineOpen ?? all.length <= COLLAPSE_OFFLINE_ABOVE);

  const row = (m: (typeof all)[number]) => (
    <MemberRow
      key={m.userId}
      member={m}
      location={
        m.userId !== me && views[m.userId]?.spaceId === spaceId
          ? locations?.get(views[m.userId].channelId)
          : undefined
      }
      online={online.has(m.userId)}
      dnd={dnd[m.userId]}
      mobile={mobile[m.userId]}
      onOpen={(anchor) => setCard({ userId: m.userId, anchor })}
    />
  );

  return (
    <section
      className="members-panel"
      ref={panel}
      style={lockedHeight === null ? undefined : { height: lockedHeight }}
    >
      <h4 className="members-heading eyebrow">
        Members
        {members &&
          ` · ${headingText(searching ? all.length : people.length, onlineCount, shownCount, searching)}`}
      </h4>
      <Input
        className="members-search"
        start={<SearchIcon />}
        type="search"
        value={query}
        onChange={(e) => search(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") search("");
        }}
        placeholder="Find a member"
        aria-label="Find a member"
      />
      <ul className="members-list">
        <MemberGroup
          label={MEMBER_GROUP_LABELS.online}
          count={groups.online.length}
          open={searching || onlineOpen}
          onToggle={() => setOnlineOpen((v) => !v)}
        >
          {groups.online.map(row)}
        </MemberGroup>
        <MemberGroup
          label={MEMBER_GROUP_LABELS.offline}
          count={groups.offline.length}
          open={showOffline}
          onToggle={() => setOfflineOpen(!showOffline)}
        >
          {groups.offline.map(row)}
        </MemberGroup>
        <MemberGroup
          label={MEMBER_GROUP_LABELS.bots}
          count={groups.bots.length}
          open={searching || botsOpen}
          onToggle={() => setBotsOpen((v) => !v)}
        >
          {groups.bots.map(row)}
        </MemberGroup>
        {searching && shownCount === 0 && (
          <li className="members-empty muted small">
            No one matches “{query.trim()}”.
          </li>
        )}
      </ul>
      {card && (
        <UserCard
          spaceId={spaceId}
          userId={card.userId}
          anchor={card.anchor}
          onClose={() => setCard(null)}
        />
      )}
    </section>
  );
}
