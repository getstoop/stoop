import { useQueryClient } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import { useState } from "react";
import { errorText } from "../../api/errors";
import { useSpaces } from "../../api/queries";
import { invalidateEvents, useEvents } from "../../api/scheduledEvents";
import { EditEvent } from "../../components/EventForm/EditEvent";
import { EventIcon } from "../../components/Icons";
import { MenuButton } from "../../components/MenuButton";
import { EVENT_GROUP_TITLES, eventGroups } from "../../core/eventList";
import type { Message } from "../../gen/stoop/chat/v1/message_pb";
import { useMinuteClock } from "../../hooks/useMinuteClock";
import { EventListRow } from "./EventListRow";

// Who sees what here, and how an event is made: the page's last line,
// and under the empty state when there is nothing to list.
const HOW_TO =
  "You see events from public channels and from private channels you belong to. To add one, type /event in a channel.";

// A space's events that are live or still to come, in the channel view's
// shape as the search and activity pages are: a header, then the list in
// three groups, Happening now, This week and Later, worked out against
// the minute clock (core/eventList), so an event moves up and drops off
// as its time passes with nothing from the server. A row opens its
// channel at the card, where every action is but one: a creator edits
// their own event from its row, in the card's own form, opened here. The
// page makes no events; that is /event in a channel.
export function EventsPage() {
  const { spaceId } = useParams({ strict: false }) as { spaceId: string };
  const now = useMinuteClock();
  const { data: spaces } = useSpaces();
  const { data: cards, error } = useEvents(spaceId);
  const space = spaces?.find((candidate) => candidate.id === spaceId);
  const groups = cards ? eventGroups(cards, now) : [];
  const queryClient = useQueryClient();
  // The event whose edit form is open, as it was when Edit was pressed.
  const [editing, setEditing] = useState<Message | null>(null);

  return (
    <div className="events-page">
      <header className="channel-header events-page-header">
        <MenuButton />
        <span className="events-page-glyph">
          <EventIcon size={18} />
        </span>
        <span className="channel-title">Events</span>
        <span className="channel-topic-rule" aria-hidden="true" />
        <span className="events-page-blurb">
          What’s coming up in {space?.name ?? "…"}
        </span>
      </header>

      <div className="events-page-scroll">
        {error && (
          <p className="error events-page-error" role="alert">
            {errorText(error)}
          </p>
        )}
        {cards && groups.length === 0 && (
          <p className="muted empty-state">
            There are no upcoming events.
            <br />
            {HOW_TO}
          </p>
        )}
        {groups.map((group) => (
          <section
            key={group.key}
            className="events-page-section"
            aria-label={EVENT_GROUP_TITLES[group.key]}
          >
            <h2 className="eyebrow events-page-section-head">
              {EVENT_GROUP_TITLES[group.key]}
            </h2>
            <ul className="events-page-list">
              {group.cards.map((card) => (
                <li key={card.id}>
                  <EventListRow
                    message={card}
                    spaceId={spaceId}
                    now={now}
                    onEdit={setEditing}
                  />
                </li>
              ))}
            </ul>
          </section>
        ))}
        {groups.length > 0 && (
          <p className="muted small events-page-note">{HOW_TO}</p>
        )}
      </div>
      {editing && (
        <EditEvent
          message={editing}
          spaceId={spaceId}
          onClose={() => {
            setEditing(null);
            // The card's own update refreshes the list too; asked here
            // as well, the row shows a save without waiting on the socket.
            invalidateEvents(queryClient, spaceId);
          }}
        />
      )}
    </div>
  );
}
