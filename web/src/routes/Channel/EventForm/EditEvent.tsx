import { useState } from "react";
import { updateEvent } from "../../../api/scheduledEvents";
import {
  checkEventEdit,
  eventFormOf,
  eventUpdate,
  placeless,
  sameEvent,
  startLocked,
} from "../../../core/eventEdit";
import { scheduledEventOf } from "../../../core/scheduledEvents";
import type { Message } from "../../../gen/stoop/chat/v1/message_pb";
import { EventForm } from ".";

// Edit an event (Edit event on its card, for its creator): the event
// form holding the event as it stands, saving the whole event back.
// Once it has started its start is kept as it is. A save that changes
// nothing just closes.
export function EditEvent({
  message,
  spaceId,
  onClose,
}: {
  message: Message;
  spaceId: string;
  onClose: () => void;
}) {
  // The event as it was when the form opened: what an edit is judged
  // against, and whether the start is locked, held for the form's life.
  const [opened] = useState(() => {
    const event = scheduledEventOf(message);
    return {
      event,
      kept: event ? eventFormOf(event) : null,
      locked: event ? startLocked(event, new Date()) : false,
    };
  });
  const { event, kept, locked } = opened;
  if (!kept) return null;
  return (
    <EventForm
      heading="Edit event"
      submitLabel="Save"
      busyLabel="Saving…"
      failureTitle="Couldn't save the event"
      spaceId={spaceId}
      channelId={message.channelId}
      initial={kept}
      checkForm={(form, now) => checkEventEdit(form, kept, now)}
      startLocked={locked}
      keepsNoPlace={placeless(kept)}
      onSubmit={async (form) => {
        if (sameEvent(form, kept)) return;
        await updateEvent(
          message.channelId,
          eventUpdate(form, message.id, event),
        );
      }}
      onClose={onClose}
      onDone={onClose}
    />
  );
}
