import { Field } from "../../../components/Field";
import { CheckIcon } from "../../../components/Icons";
import { Select } from "../../../components/Select";
import {
  EVENT_ADDRESS_MAX,
  type EventField,
  type EventForm,
  type EventPlaceKind,
  eventCount,
  withEventField,
} from "../../../core/eventForm";
import type { Channel } from "../../../gen/stoop/chat/v1/channel_pb";

const KINDS: { kind: EventPlaceKind; label: string }[] = [
  { kind: "voice", label: "Voice room" },
  { kind: "address", label: "In person" },
  { kind: "link", label: "Link" },
];

// Where: the kind of place, picked explicitly from three halves of one
// control as a poll's one-or-several is, and under it the one field for
// that kind: the voice rooms this event may use, an in-person place as
// text, or a web link. Each kind keeps what was typed in it.
export function PlaceFields({
  form,
  rooms,
  ids,
  errors,
  locked,
  noPlaceOption = false,
  onChange,
  onLeave,
}: {
  form: EventForm;
  // The voice rooms the event may use (core/eventForm eventRooms).
  rooms: Channel[];
  ids: Record<"place" | "room" | "address" | "link", string>;
  errors: Record<"place" | "room" | "address" | "link", string | null>;
  locked: boolean;
  // The room list offers "No place set" first: an edit of an event
  // whose voice room was deleted, which may go on having none.
  noPlaceOption?: boolean;
  onChange: (form: EventForm) => void;
  onLeave: (field: EventField) => void;
}) {
  return (
    <>
      <fieldset className="event-form-group" id={ids.place}>
        <legend className="event-form-legend">Where</legend>
        <div className="segmented">
          {KINDS.map(({ kind, label }) => {
            const on = form.placeKind === kind;
            return (
              <button
                key={kind}
                type="button"
                className={`segment${on ? " on" : ""}`}
                aria-pressed={on}
                disabled={locked}
                onClick={() =>
                  onChange(withEventField(form, "placeKind", kind))
                }
              >
                {on && <CheckIcon />}
                {label}
              </button>
            );
          })}
        </div>
        {errors.place && (
          <p className="error field-error" role="alert">
            {errors.place}
          </p>
        )}
      </fieldset>
      {form.placeKind === "voice" &&
        (rooms.length > 0 ? (
          <Field label="Voice room" error={errors.room}>
            <Select
              id={ids.room}
              value={form.voiceChannelId}
              disabled={locked}
              onChange={(event) =>
                onChange(
                  withEventField(form, "voiceChannelId", event.target.value),
                )
              }
            >
              {noPlaceOption && <option value="">No place set</option>}
              {rooms.map((room) => (
                <option key={room.id} value={room.id}>
                  {room.name}
                </option>
              ))}
            </Select>
          </Field>
        ) : (
          <div className="event-form-no-rooms">
            <p className="hint">No voice room can be used for an event here.</p>
            {errors.room && (
              <p className="error field-error" role="alert">
                {errors.room}
              </p>
            )}
          </div>
        ))}
      {form.placeKind === "address" && (
        <Field
          label="Place"
          counter={eventCount(form.address, EVENT_ADDRESS_MAX)}
          hint="An address or a few words. Shown as written."
          error={errors.address}
        >
          <input
            id={ids.address}
            name="event-address"
            value={form.address}
            placeholder="Corner of Maple and 3rd"
            autoComplete="off"
            readOnly={locked}
            onChange={(event) =>
              onChange(withEventField(form, "address", event.target.value))
            }
            onBlur={() => onLeave("address")}
          />
        </Field>
      )}
      {form.placeKind === "link" && (
        <Field
          label="Link"
          hint="A web address. It opens in a new tab for anyone who can see the event."
          error={errors.link}
        >
          <input
            id={ids.link}
            name="event-link"
            inputMode="url"
            value={form.link}
            placeholder="https://"
            autoComplete="off"
            spellCheck={false}
            readOnly={locked}
            onChange={(event) =>
              onChange(withEventField(form, "link", event.target.value))
            }
            onBlur={() => onLeave("link")}
          />
        </Field>
      )}
    </>
  );
}
