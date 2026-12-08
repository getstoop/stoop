import { Link } from "@tanstack/react-router";
import {
  useChannels,
  useMe,
  useSpaces,
  useSpaceVoice,
} from "../../api/queries";
import { messageSearch } from "../../api/shareLinks";
import { ChannelName } from "../../components/ChannelName";
import {
  CheckIcon,
  ClockIcon,
  LinkIcon,
  MapPinIcon,
  PencilIcon,
} from "../../components/Icons";
import { Tooltip } from "../../components/Tooltip";
import { SpeakerIcon } from "../../components/VoiceIcons";
import { eventRowTime, eventTile } from "../../core/eventList";
import {
  eventPermissions,
  eventState,
  linkShown,
  myEventResponse,
  scheduledEventOf,
} from "../../core/scheduledEvents";
import { ChannelKind } from "../../gen/stoop/chat/v1/channel_pb";
import {
  EventResponse,
  type Message,
} from "../../gen/stoop/chat/v1/message_pb";

// One event on the Events page: the date tile, the title, when (in the
// reader's zone), where, the channel it was posted in, how many are going
// and the reader's own answer. The row is a link to the card in its
// channel, as a search result is, where every action is; where the card
// has a link or a copy button, the row has only the words. The one
// exception is its creator's Edit event, a button beside the link (a
// button cannot sit inside one), which opens the card's edit form here.
export function EventListRow({
  message,
  spaceId,
  now,
  onEdit,
}: {
  message: Message;
  spaceId: string;
  now: Date;
  // Its creator pressed Edit event.
  onEdit: (message: Message) => void;
}) {
  const { data: channels } = useChannels(spaceId);
  const { data: spaces } = useSpaces();
  const { data: me } = useMe();
  const voiceOn = useSpaceVoice(spaces?.find((space) => space.id === spaceId));
  const event = scheduledEventOf(message);
  if (!event) return null;
  const live = eventState(event, now) === "live";
  const tile = eventTile(event);
  const channel = channels?.find(
    (candidate) => candidate.id === message.channelId,
  );
  const answer = myEventResponse(event, me?.id);

  // Its creator may edit it from here while it is still to come or live;
  // every other action stays on the card.
  const mayEdit = eventPermissions({
    message,
    myUserId: me?.id,
    canModerate: false,
    canPin: false,
    now,
  }).edit;

  const link = (
    <Link
      to="/s/$spaceId/c/$channelId"
      params={{ spaceId, channelId: message.channelId }}
      search={messageSearch(message.id, message.threadRootId)}
      className="events-page-row-link"
    >
      <span className="events-page-tile">
        <span className="eyebrow">{tile?.weekday}</span>
        <span className="events-page-tile-day">{tile?.day}</span>
      </span>
      <span className="events-page-main">
        <span className="events-page-title">
          {event.title || message.content}
        </span>
        <span className="events-page-meta muted small">
          <span className="events-page-fact">
            <ClockIcon />
            {eventRowTime(event, now)}
          </span>
          <RowPlace
            message={message}
            voiceRoomName={(id) =>
              voiceOn
                ? channels?.find(
                    (room) => room.id === id && room.kind === ChannelKind.VOICE,
                  )?.name
                : undefined
            }
          />
          <span className="events-page-fact">
            {channel ? <ChannelName channel={channel} /> : "…"}
          </span>
        </span>
      </span>
      <span className="events-page-side">
        <span className="muted small">{event.going.length} going</span>
        {answer === EventResponse.GOING && (
          <span className="events-page-answer going">
            <CheckIcon />
            Going
          </span>
        )}
        {answer === EventResponse.NOT_GOING && (
          <span className="events-page-answer">Can’t go</span>
        )}
      </span>
    </Link>
  );

  return (
    <div className={`events-page-row${live ? " live" : ""}`}>
      {link}
      {mayEdit && (
        <Tooltip text="Edit event" describes={false}>
          <button
            type="button"
            className="icon-button events-page-edit"
            aria-label={`Edit event: ${event.title || message.content}`}
            onClick={() => onEdit(message)}
          >
            <PencilIcon />
          </button>
        </Tooltip>
      )}
    </div>
  );
}

// Where the event is, as words: a voice room by its name, or "A private
// room" when the reader cannot see it or voice is off (as the card says);
// an in-person place as written; a link without its scheme.
function RowPlace({
  message,
  voiceRoomName,
}: {
  message: Message;
  voiceRoomName: (id: string) => string | undefined;
}) {
  const kind = scheduledEventOf(message)?.place?.kind;
  switch (kind?.case) {
    case "voiceChannelId":
      return (
        <span className="events-page-fact">
          <SpeakerIcon />
          {voiceRoomName(kind.value) ?? "A private room"}
        </span>
      );
    case "address":
      return (
        <span className="events-page-fact">
          <MapPinIcon />
          {kind.value}
        </span>
      );
    case "link":
      return (
        <span className="events-page-fact">
          <LinkIcon />
          {linkShown(kind.value)}
        </span>
      );
    default:
      return null;
  }
}
