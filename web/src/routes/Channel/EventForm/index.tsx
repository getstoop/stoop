import {
  type FormEvent,
  type KeyboardEvent,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { errorText, fieldError } from "../../../api/errors";
import { useChannels, useSpaces, useSpaceVoice } from "../../../api/queries";
import { composing, keepFocusIn } from "../../../components/dialogKeys";
import { Field } from "../../../components/Field";
import { EventIcon } from "../../../components/Icons";
import { Modal } from "../../../components/Modal";
import {
  checkEventForm,
  EVENT_TITLE_MAX,
  type EventField,
  type EventFormCheck,
  type EventProblem,
  eventCount,
  eventFieldOf,
  eventProblemText,
  eventRooms,
  type EventForm as Form,
  newEventForm,
  withEventField,
} from "../../../core/eventForm";
import { notice } from "../../../stores/dialogs";
import { PlaceFields } from "./PlaceFields";
import { refusal, sentence } from "./refusal";
import { TimeFields } from "./TimeFields";
import { WhoSees } from "./WhoSees";

// How often the form judges its times again while it is open, so a start
// that goes by meanwhile is said before it is sent.
const TICK_MS = 15_000;

// The fields in the order they are laid out: the first with a problem
// takes focus when a submit is refused.
const ORDER: EventField[] = [
  "title",
  "start",
  "end",
  "place",
  "room",
  "address",
  "link",
  "details",
];

// A problem said as soon as it is there. The rest (a field left empty, a
// link that is not one yet) wait until the field is left or a submit is
// tried, so typing is not met with an error at its first letter.
const AT_ONCE = new Set<EventProblem>([
  "long",
  "control",
  "direction",
  "past",
  "overWithoutEnd",
]);

// An event's form (docs/architecture/web.md → Events), in a Modal: the
// title, the start, an optional end, where (a voice room, an in-person
// place or a link) and details, with a line on who will see it. Every
// field is checked before anything is sent (core/eventForm), and a
// problem is said under its field; a refusal from the server lands on
// the field it names, or above the actions when it names none. The
// submit is off while one is out: an event has no idempotency key. The
// event belongs to the channel the form was opened in. What a submit
// does is the caller's (NewEvent creates one), so the same form can
// serve an edit.
export function EventForm({
  heading,
  submitLabel,
  busyLabel,
  failureTitle,
  spaceId,
  channelId,
  initial,
  onSubmit,
  onClose,
  onDone,
  checkForm = checkEventForm,
  startLocked = false,
  keepsNoPlace = false,
}: {
  // The dialog's title: "New event".
  heading: string;
  // The submit button, and what it says while the request is out.
  submitLabel: string;
  busyLabel: string;
  // A refusal's lead: "Couldn't create the event".
  failureTitle: string;
  spaceId: string;
  channelId: string;
  // The values it opens with: the title typed after /event, or an
  // event's values.
  initial?: Partial<Form>;
  // Sends the form. A rejection is the server's refusal; the form says it.
  onSubmit: (form: Form, channelId: string) => Promise<void>;
  onClose: () => void;
  // The submit went through.
  onDone: () => void;
  // How the form is judged before it is sent: as a new event, unless an
  // edit says otherwise (core/eventEdit checkEventEdit).
  checkForm?: (form: Form, now: Date) => EventFormCheck;
  // The start has come and can no longer change (an edit of a live
  // event): its picker is shown but cannot be opened.
  startLocked?: boolean;
  // An edit of an event whose voice room was deleted: no room is chosen
  // for the reader, and "No place set" stays on offer.
  keepsNoPlace?: boolean;
}) {
  const formId = useId();
  const id = (field: string) => `${formId}-${field}`;
  const [channel] = useState(channelId);
  const { data: channels } = useChannels(spaceId);
  const { data: spaces } = useSpaces();
  const space = spaces?.find((each) => each.id === spaceId);
  const voiceOn = useSpaceVoice(space);
  const home = channels?.find((each) => each.id === channel);
  const rooms = voiceOn ? eventRooms(channels ?? [], home) : [];
  const [form, setForm] = useState(() => newEventForm(initial));
  const [now, setNow] = useState(() => new Date());
  // The fields left once, whose every problem is said.
  const [visited, setVisited] = useState<ReadonlySet<EventField>>(
    () => new Set(),
  );
  // A submit was tried: every problem is said.
  const [tried, setTried] = useState(false);
  const [refused, setRefused] = useState<{
    field: EventField;
    message: string;
  } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [posting, setPosting] = useState(false);
  const check = checkForm(form, now);
  // The guard against a second submit, set at once: state alone lets two
  // submits in one task both through.
  const postingRef = useRef(false);
  // Whether the form is still open when the answer comes.
  const open = useRef(true);
  useEffect(() => {
    // Set again on mount: StrictMode unmounts and mounts it once more.
    open.current = true;
    const tick = window.setInterval(() => setNow(new Date()), TICK_MS);
    return () => {
      open.current = false;
      window.clearInterval(tick);
    };
  }, []);

  // A voice room is chosen for the reader: the first the event may use.
  // With none to use, a new form starts on In person instead.
  const firstRoom = rooms[0]?.id;
  const roomsKnown = channels !== undefined && spaces !== undefined;
  useEffect(() => {
    if (!roomsKnown || keepsNoPlace) return;
    setForm((current) => {
      if (current.placeKind !== "voice" || current.voiceChannelId !== "")
        return current;
      return firstRoom
        ? { ...current, voiceChannelId: firstRoom }
        : { ...current, placeKind: "address" };
    });
  }, [roomsKnown, firstRoom, keepsNoPlace]);
  // Voice room picked later with none chosen (an edit that opened on In
  // person or Link): the first room is chosen then, as the select shows.
  // Not for an event that has no place: "No place set" is a choice there.
  const noRoom = form.placeKind === "voice" && form.voiceChannelId === "";
  useEffect(() => {
    if (!noRoom || !firstRoom || keepsNoPlace) return;
    setForm((current) => ({ ...current, voiceChannelId: firstRoom }));
  }, [noRoom, firstRoom, keepsNoPlace]);

  const change = (next: Form) => {
    setForm(next);
    setFailure(null);
    setRefused(null);
    setNow(new Date());
  };
  const leave = (field: EventField) =>
    setVisited((current) => new Set(current).add(field));

  const errorOf = (field: EventField): string | null => {
    if (refused?.field === field) return refused.message;
    const problem = check.problems[field];
    if (!problem) return null;
    if (!tried && !visited.has(field) && !AT_ONCE.has(problem)) return null;
    return eventProblemText(field, problem);
  };

  const focusField = (field: EventField) => {
    // With no end shown, an end's problem is said under "Add an end time".
    const shown = field === "end" && !form.hasEnd ? "add-end" : field;
    const element = document.getElementById(id(shown));
    const target =
      element instanceof HTMLFieldSetElement
        ? element.querySelector<HTMLElement>("button")
        : element;
    target?.focus();
  };

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (postingRef.current) return;
    // Judged again at this moment: the start may have gone by.
    const sentAt = new Date();
    setNow(sentAt);
    const judged = checkForm(form, sentAt);
    if (!judged.ok) {
      setTried(true);
      const first = ORDER.find((field) => judged.problems[field]);
      if (first) focusField(first === "room" && !firstRoom ? "place" : first);
      return;
    }
    postingRef.current = true;
    setPosting(true);
    setFailure(null);
    setRefused(null);
    try {
      await onSubmit(form, channel);
    } catch (err) {
      postingRef.current = false;
      // Closed meanwhile: the form is gone, so the refusal is a notice.
      if (!open.current) {
        notice({ title: failureTitle, body: errorText(err) });
        return;
      }
      setPosting(false);
      const named = fieldError(err);
      const field = named && eventFieldOf(named.field);
      if (named && field) {
        setRefused({ field, message: sentence(named.message) });
        focusField(field);
      } else {
        setFailure(refusal(err, failureTitle));
      }
      return;
    }
    if (open.current) onDone();
  };

  // Cmd or Ctrl with Enter sends from anywhere in the dialog; Tab goes
  // round it. Not while a picker's panel is open: that Enter settles the
  // panel's value, which this render's form does not hold yet.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    keepFocusIn(event);
    if (event.key !== "Enter" || composing(event)) return;
    if (event.currentTarget.querySelector(".date-time-panel")) return;
    if (event.metaKey || event.ctrlKey) {
      event.preventDefault();
      void submit();
    }
  };
  // Enter in the title goes on to the start rather than sending.
  const onTitleKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter" || composing(event)) return;
    if (event.metaKey || event.ctrlKey) return;
    event.preventDefault();
    document.getElementById(id("start"))?.focus();
  };

  return (
    // Holds the whole dialog, so Tab goes round it rather than out to
    // the page (the Modal has no trap of its own), and the shortcut
    // reaches the actions too.
    // biome-ignore lint/a11y/noStaticElementInteractions: keys for the dialog it holds
    <div className="event-form-dialog" onKeyDown={onKeyDown}>
      <Modal
        title={heading}
        icon={
          <span className="event-form-mark">
            <EventIcon size={18} />
          </span>
        }
        onClose={onClose}
        footer={
          <>
            <button type="button" className="chip" onClick={onClose}>
              Cancel
            </button>
            <button
              type="submit"
              form={formId}
              className="primary"
              disabled={posting}
              aria-busy={posting || undefined}
            >
              {posting ? busyLabel : submitLabel}
            </button>
          </>
        }
      >
        <form
          id={formId}
          className="modal-form event-form"
          onSubmit={submit}
          noValidate
        >
          <Field
            label="Title"
            counter={eventCount(form.title, EVENT_TITLE_MAX)}
            error={errorOf("title")}
          >
            <input
              id={id("title")}
              name="event-title"
              value={form.title}
              placeholder="What's happening?"
              autoComplete="off"
              readOnly={posting}
              onChange={(event) =>
                change(withEventField(form, "title", event.target.value))
              }
              onBlur={() => leave("title")}
              onKeyDown={onTitleKey}
            />
          </Field>
          <TimeFields
            form={form}
            now={now}
            ids={{ start: id("start"), end: id("end"), addEnd: id("add-end") }}
            errors={{ start: errorOf("start"), end: errorOf("end") }}
            locked={posting}
            startLocked={startLocked}
            onChange={change}
            onLeave={leave}
          />
          <PlaceFields
            noPlaceOption={keepsNoPlace}
            form={form}
            rooms={rooms}
            ids={{
              place: id("place"),
              room: id("room"),
              address: id("address"),
              link: id("link"),
            }}
            errors={{
              place: errorOf("place"),
              room: errorOf("room"),
              address: errorOf("address"),
              link: errorOf("link"),
            }}
            locked={posting}
            onChange={change}
            onLeave={leave}
          />
          <Field label="Details" counter="Optional" error={errorOf("details")}>
            <textarea
              id={id("details")}
              name="event-details"
              rows={3}
              value={form.details}
              readOnly={posting}
              onChange={(event) =>
                change(withEventField(form, "details", event.target.value))
              }
              onBlur={() => leave("details")}
            />
          </Field>
          <WhoSees spaceName={space?.name} channel={home} />
          {failure && (
            <p className="error event-form-failure" role="alert">
              {failure}
            </p>
          )}
        </form>
      </Modal>
    </div>
  );
}
