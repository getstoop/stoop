import { createEvent } from "../../../api/scheduledEvents";
import { eventRequest } from "../../../core/eventForm";
import { EventForm } from ".";

// Create an event (/event, or "Create an event" in the plus's menu): the
// event form, empty but for the title typed after the command, posting
// a new card to the channel it was opened in.
export function NewEvent({
  spaceId,
  channelId,
  title = "",
  onClose,
  onPosted,
}: {
  spaceId: string;
  channelId: string;
  // The words typed after /event.
  title?: string;
  onClose: () => void;
  onPosted: () => void;
}) {
  return (
    <EventForm
      heading="New event"
      submitLabel="Create event"
      busyLabel="Creating…"
      failureTitle="Couldn't create the event"
      spaceId={spaceId}
      channelId={channelId}
      initial={{ title }}
      onSubmit={(form, channel) => createEvent(eventRequest(form, channel))}
      onClose={onClose}
      onDone={onPosted}
    />
  );
}
