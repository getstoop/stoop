import { CopyButton } from "../../../../components/CopyButton";
import { LinkIcon, MapPinIcon } from "../../../../components/Icons";
import { SpeakerIcon } from "../../../../components/VoiceIcons";
import { linkShown } from "../../../../core/scheduledEvents";
import type { Channel } from "../../../../gen/stoop/chat/v1/channel_pb";
import type { EventPlace as Place } from "../../../../gen/stoop/chat/v1/message_pb";

// Where an event is, on its card: a voice room by its name, or "A
// private room" when the reader cannot see it or voice is off (the card
// carries only its id); an in-person place as plain text, with a copy
// button; a link without its scheme, opened in a new tab as a link in a
// message is. "No place set" once a voice room it named is deleted.
export function EventPlace({
  place,
  room,
}: {
  place: Place | undefined;
  // The voice room, when the reader can see it and voice is on.
  room: Channel | undefined;
}) {
  const kind = place?.kind;
  switch (kind?.case) {
    case "voiceChannelId":
      return (
        <p className="event-line">
          <SpeakerIcon />
          <span className="event-line-text">
            {room ? room.name : "A private room"}
          </span>
          {room && <span className="muted small">voice room</span>}
        </p>
      );
    case "address":
      return (
        <p className="event-line">
          <MapPinIcon />
          <span className="event-line-text">{kind.value}</span>
          <CopyButton text={kind.value} label="Copy place" icon />
        </p>
      );
    case "link":
      return (
        <p className="event-line">
          <LinkIcon />
          <a
            className="md-link event-line-text"
            href={kind.value}
            target="_blank"
            rel="noopener noreferrer"
            title={kind.value}
          >
            {linkShown(kind.value)}
          </a>
        </p>
      );
    default:
      return (
        <p className="event-line muted">
          <MapPinIcon />
          <span className="event-line-text">No place set</span>
        </p>
      );
  }
}
