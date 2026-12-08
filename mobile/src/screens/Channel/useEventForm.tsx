import type { ChannelHeader } from "@stoop/core/channelHeader";
import { checkEventEdit, eventFormOf, eventUpdate, placeless, sameEvent, startLocked } from "@stoop/core/eventEdit";
import { type EventForm as Form, eventRequest, eventRooms } from "@stoop/core/eventForm";
import { scheduledEventOf } from "@stoop/core/scheduledEvents";
import type { Message, ScheduledEvent } from "@stoop/gen/stoop/chat/v1/message_pb";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import type { ChannelEngine } from "./channelEngine";
import EventForm from "./EventForm";
import { lateRefusalText } from "./eventFormRules";

// An edit's form holds the event as it was when the form opened: what an
// edit is judged against, whether its start is locked, and the event
// itself, whose own instants are sent back for times left as they were.
type Editing = { messageId: string; event: ScheduledEvent; kept: Form; locked: boolean };

// The event's form on the channel screen (EventForm): opened to create
// one from Event in the attach sheet or /event (with the words after it
// as its title), or to edit one from Edit event in its card's menu, once
// that menu has gone (`editAfterMenu`; the form is a modal of its own,
// which iOS would not present over one being dismissed). It is held with
// the channel and the log it was opened on, as the poll's form is: it
// posts there whatever the screen shows by then, and goes when the
// screen shows another channel. The reader's new card is followed as
// their poll is (`onPosted`); a refusal after the form has gone is said
// over the composer (`notify`). An edit that changes nothing just closes.
export function useEventForm({
  channelId,
  engine,
  header,
  menuOpen,
  onPosted,
  notify,
}: {
  channelId: string;
  engine: ChannelEngine;
  header: ChannelHeader | null;
  // Whether a message's menu is up, for an edit picked in it.
  menuOpen: boolean;
  onPosted: () => void;
  notify: (title: string, body?: string) => void;
}): {
  shown: boolean;
  openNew: (title: string) => void;
  editAfterMenu: (message: Message) => void;
  form: ReactNode;
} {
  const [formFor, setFormFor] = useState<{
    channelId: string;
    engine: ChannelEngine;
    title: string;
    editing: Editing | null;
  } | null>(null);
  if (formFor && formFor.channelId !== channelId) setFormFor(null);
  const openNew = useCallback(
    (title: string) => setFormFor({ channelId, engine, title, editing: null }),
    [channelId, engine],
  );
  const edit = useCallback(
    (message: Message) => {
      const event = scheduledEventOf(message);
      if (!event) return;
      const editing = {
        messageId: message.id,
        event,
        kept: eventFormOf(event),
        locked: startLocked(event, new Date()),
      };
      setFormFor({ channelId, engine, title: "", editing });
    },
    [channelId, engine],
  );
  // Edit event picked in the card's menu: opened once the menu has gone.
  const pending = useRef<Message | null>(null);
  if (pending.current && pending.current.channelId !== channelId) pending.current = null;
  const editAfterMenu = useCallback((message: Message) => {
    pending.current = message;
  }, []);
  useEffect(() => {
    const message = pending.current;
    if (menuOpen || !message) return;
    pending.current = null;
    edit(message);
  }, [menuOpen, edit]);

  const close = useCallback(() => setFormFor(null), []);
  const space = header?.space;
  const home = header?.channel;
  let form: ReactNode = null;
  if (formFor && home && space) {
    const rooms = space.voiceEnabled ? eventRooms([...header.rooms.values()], home) : [];
    const { editing } = formFor;
    const lead = editing ? "Couldn't save the event" : "Couldn't create the event";
    form = (
      <EventForm
        key={`${formFor.channelId}/${editing?.messageId ?? "new"}`}
        heading={editing ? "Edit event" : "Create an event"}
        submitLabel={editing ? "Save" : "Create event"}
        busyLabel={editing ? "Saving…" : "Creating…"}
        failureLead={lead}
        channel={home}
        spaceName={space.name}
        rooms={rooms}
        initial={editing ? editing.kept : { title: formFor.title }}
        isNew={!editing}
        checkForm={editing ? (current, now) => checkEventEdit(current, editing.kept, now) : undefined}
        startLocked={editing?.locked}
        placeless={!!editing && placeless(editing.kept)}
        onSubmit={async (current) => {
          if (!editing) {
            const { channelId: _channel, ...request } = eventRequest(current, formFor.channelId);
            await formFor.engine.createEvent(request);
            return;
          }
          if (sameEvent(current, editing.kept)) return;
          await formFor.engine.updateEvent(eventUpdate(current, editing.messageId, editing.event));
        }}
        onDone={editing ? () => {} : onPosted}
        onLateFailure={(err) => notify(lead, lateRefusalText(err))}
        onClose={close}
      />
    );
  }
  return { shown: !!formFor, openNew, editAfterMenu, form };
}
