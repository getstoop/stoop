import { checkEventEdit, eventFormOf, eventUpdate, placeless, sameEvent, startLocked } from "@stoop/core/eventEdit";
import { eventRooms } from "@stoop/core/eventForm";
import { scheduledEventOf } from "@stoop/core/scheduledEvents";
import type { Channel } from "@stoop/gen/stoop/chat/v1/channel_pb";
import type { Message } from "@stoop/gen/stoop/chat/v1/message_pb";
import type { Space } from "@stoop/gen/stoop/chat/v1/space_pb";
import { useState } from "react";
import { updateEvent } from "../../api/events";
import EventForm from "../Channel/EventForm";
import { lateRefusalText } from "../Channel/eventFormRules";

const LEAD = "Couldn't save the event";

// Edit event from a row of the Events screen: the card's own form
// (Channel/EventForm in edit mode, as useEventForm opens it from the
// card's menu), held on the event as it was when it opened. Its start is
// locked once the event has begun, a save that changes nothing just
// closes, and the rooms it may move to are the space's, by the event's
// channel's rules, all from what the screen already loaded. A save goes
// straight to the server (UpdateEvent); once it is in, `onSaved` asks the
// list again. A refusal after the form has started to go is the screen's
// to say (`notify`), once no sheet of its own is in the way.
export default function EventEditForm({
  card,
  channel,
  space,
  channels,
  origin,
  token,
  onSaved,
  notify,
  onClose,
}: {
  card: Message;
  // The event's channel, as the screen's list has it.
  channel: Channel;
  space: Space;
  // The space's channels the reader can see, for the voice rooms.
  channels: readonly Channel[];
  origin: string;
  token: string;
  onSaved: () => void;
  notify: (title: string, body?: string) => void;
  onClose: () => void;
}) {
  // The event as it was when the form opened.
  const [opened] = useState(() => {
    const event = scheduledEventOf(card);
    return event ? { event, kept: eventFormOf(event), locked: startLocked(event, new Date()) } : null;
  });
  if (!opened) return null;
  const { event, kept, locked } = opened;
  return (
    <EventForm
      heading="Edit event"
      submitLabel="Save"
      busyLabel="Saving…"
      failureLead={LEAD}
      channel={channel}
      spaceName={space.name}
      rooms={space.voiceEnabled ? eventRooms(channels, channel) : []}
      initial={kept}
      isNew={false}
      checkForm={(current, now) => checkEventEdit(current, kept, now)}
      startLocked={locked}
      placeless={placeless(kept)}
      onSubmit={async (current) => {
        if (sameEvent(current, kept)) return;
        await updateEvent(origin, token, eventUpdate(current, card.id, event));
        onSaved();
      }}
      onDone={() => {}}
      onLateFailure={(err) => notify(LEAD, lateRefusalText(err))}
      onClose={onClose}
    />
  );
}
