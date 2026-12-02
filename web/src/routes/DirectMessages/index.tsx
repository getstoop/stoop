import { Outlet } from "@tanstack/react-router";
import { useState } from "react";
import { useDirectMessages } from "../../api/dms";
import { useMe } from "../../api/queries";
import { SearchIcon } from "../../components/Icons";
import { Input } from "../../components/Input";
import { closeDrawerOnLink } from "../../components/MenuButton";
import { NewConversation } from "../../components/NewConversation";
import { dmMatches } from "../../core/dms";
import { DMRow } from "./DMRow";

// /dm: the direct-message list in the sidebar slot (so the phone drawer
// works unchanged), the conversation via Outlet. A DM is a channel with
// no space; ChannelView renders it with spaceId "". A conversation with
// more than two people is a group, named after who is in it.
export function DMLayout() {
  const { data: dms } = useDirectMessages();
  // A closed conversation stays in the data, so a link to it still
  // resolves, and off the list, which is what closing meant.
  const listed = dms?.filter((dm) => !dm.closed);
  const [picking, setPicking] = useState(false);
  // The search narrows the list to the conversations with someone whose
  // name or handle holds what was typed.
  const { data: me } = useMe();
  const [query, setQuery] = useState("");
  const shown = listed?.filter((dm) => dmMatches(dm, me?.id, query));

  return (
    <>
      <aside
        className="channel-sidebar dm-sidebar"
        onClickCapture={(e) => {
          closeDrawerOnLink(e);
          // Opening a conversation ends the search: a list left narrowed
          // would hide the rows that go unread while it is read.
          if ((e.target as HTMLElement).closest("a")) setQuery("");
        }}
      >
        <header className="sidebar-header">
          {/* .sidebar-header is a column; the row is what puts the
              control beside the name, as the space sidebar does. */}
          <div className="sidebar-header-row">
            <span className="space-name">Direct messages</span>
            <button
              type="button"
              className="icon-button"
              aria-label="New conversation"
              title="New conversation"
              onClick={() => setPicking(true)}
            >
              +
            </button>
          </div>
        </header>
        {listed && listed.length > 0 && (
          <Input
            className="dm-search"
            start={<SearchIcon />}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setQuery("");
            }}
            placeholder="Find a conversation"
            aria-label="Find a conversation"
          />
        )}
        <div className="channel-list dm-list">
          {shown?.map(
            (dm) => dm.channel && <DMRow key={dm.channel.id} dm={dm} />,
          )}
          {listed && listed.length > 0 && shown?.length === 0 && (
            <p className="muted small dm-empty">No conversations match.</p>
          )}
          {listed && listed.length === 0 && (
            <p className="muted small dm-empty">
              No conversations yet. Start one with the + above, or click
              someone's name and choose Message.
            </p>
          )}
        </div>
      </aside>
      <Outlet />
      {picking && <NewConversation onClose={() => setPicking(false)} />}
    </>
  );
}
