import { useNavigate } from "@tanstack/react-router";
import {
  pressEventAnswer,
  usePendingAnswer,
} from "../../../../api/scheduledEvents";
import { joinVoice } from "../../../../api/voice";
import { Avatar } from "../../../../components/Avatar";
import { CheckIcon, ExternalLinkIcon } from "../../../../components/Icons";
import { SpeakerIcon } from "../../../../components/VoiceIcons";
import { authorShown } from "../../../../core/author";
import type { MentionMembers } from "../../../../core/mentions";
import {
  type EventState,
  goingLine,
  myEventResponse,
  takesAnswers,
} from "../../../../core/scheduledEvents";
import type { Channel } from "../../../../gen/stoop/chat/v1/channel_pb";
import {
  EventResponse,
  type Message,
  type MessageAuthor,
  type ScheduledEvent,
} from "../../../../gen/stoop/chat/v1/message_pb";
import { AddToCalendar } from "./AddToCalendar";

// The faces shown before the line about who is going.
const FACES = 4;

// Who is going, and the card's actions: while the event is live, Join
// its voice room (as the sidebar joins one) or Open its link, first;
// then Going and Can't go while it still takes answers, and at the end
// Add to calendar. A second press
// of the reader's own answer takes it back. The card changes only when
// the server answers; the pressed button shows it is on its way.
export function EventAnswers({
  message,
  event,
  state,
  room,
  spaceId,
  myUserId,
  members,
}: {
  message: Message;
  event: ScheduledEvent;
  state: EventState;
  // The voice room, when the reader can see it and voice is on.
  room: Channel | undefined;
  spaceId: string;
  myUserId: string | undefined;
  members: MentionMembers;
}) {
  const navigate = useNavigate();
  const pending = usePendingAnswer(message.id);
  const mine = myEventResponse(event, myUserId);
  const shown = (person: MessageAuthor) =>
    authorShown(person, members) ?? person;
  const nameOf = (person: MessageAuthor) => {
    const author = shown(person);
    return author.displayName || author.username || "Someone";
  };
  const live = state === "live";
  const link =
    event.place?.kind.case === "link" ? event.place.kind.value : null;
  const answers = takesAnswers(state);

  const answer = (response: EventResponse, label: string) => {
    const on = mine === response;
    const waiting = pending === response;
    return (
      <button
        type="button"
        className={`chip event-answer${on ? " active" : ""}${waiting ? " pending" : ""}`}
        aria-pressed={on}
        aria-busy={waiting || undefined}
        aria-disabled={pending !== null || undefined}
        onClick={() => void pressEventAnswer(message, response, myUserId)}
      >
        {on && <CheckIcon />}
        {label}
      </button>
    );
  };

  return (
    <>
      <p className="event-going muted small">
        {event.going.length > 0 && (
          <span className="event-faces" aria-hidden="true">
            {event.going.slice(0, FACES).map((person) => {
              const author = shown(person);
              return (
                <Avatar
                  key={person.id}
                  name={nameOf(person)}
                  fileId={author.avatarFileId}
                  kind={author.kind}
                  size="small"
                />
              );
            })}
          </span>
        )}
        <span>{goingLine(event, myUserId, nameOf)}</span>
      </p>
      {(answers || (live && (room || link))) && (
        <div className="event-actions">
          {live && room && (
            <button
              type="button"
              className="primary event-join"
              onClick={() => {
                joinVoice(spaceId, room.id);
                navigate({
                  to: "/s/$spaceId/c/$channelId",
                  params: { spaceId, channelId: room.id },
                });
              }}
            >
              <SpeakerIcon />
              Join {room.name}
            </button>
          )}
          {live && link && (
            <a
              className="primary event-join"
              href={link}
              target="_blank"
              rel="noopener noreferrer"
            >
              <ExternalLinkIcon />
              Open link
            </a>
          )}
          {answers && answer(EventResponse.GOING, "Going")}
          {answers && answer(EventResponse.NOT_GOING, "Can’t go")}
          {answers && (
            <AddToCalendar message={message} spaceId={spaceId} room={room} />
          )}
        </div>
      )}
    </>
  );
}
