import { useEffect, useRef, useState } from "react";
import { DateTimeField } from "../../../components/DateTimeField";
import { Field } from "../../../components/Field";
import { CloseIcon, PlusIcon } from "../../../components/Icons";
import { parseLocalInput, zoneLabel } from "../../../core/dates";
import {
  type EventField,
  type EventForm,
  endBounds,
  startBounds,
  withEnd,
  withEventField,
} from "../../../core/eventForm";

// When: the start, picked with DateTimeField from today to a year ahead,
// then either "Add an end time" or the end, picked from the start's day
// to seven days on, with a button that takes it away again. Each picker
// names the zone its times are read in. Once an edited event has started
// its start stays as it is, and says why.
export function TimeFields({
  form,
  now,
  ids,
  errors,
  locked,
  startLocked = false,
  onChange,
  onLeave,
}: {
  form: EventForm;
  now: Date;
  ids: { start: string; end: string; addEnd: string };
  // The words under each field, or null.
  errors: { start: string | null; end: string | null };
  locked: boolean;
  // The event has started: its start is shown but cannot change.
  startLocked?: boolean;
  onChange: (form: EventForm) => void;
  // A picker closed: its field has been visited.
  onLeave: (field: EventField) => void;
}) {
  // Focus follows an end being added or taken away.
  const [focusNext, setFocusNext] = useState<string | null>(null);
  useEffect(() => {
    if (focusNext === null) return;
    document.getElementById(focusNext)?.focus();
    setFocusNext(null);
  });
  // A picker that was opened and has closed again: its field has been
  // visited. DateTimeField also reports "closed" as it mounts, which is
  // not a visit.
  const opened = useRef(new Set<EventField>());
  const openChange = (field: EventField) => (open: boolean) => {
    if (open) opened.current.add(field);
    else if (opened.current.delete(field)) onLeave(field);
  };
  const zoneAt = (value: string) => {
    const at = parseLocalInput(value);
    return `In your time zone: ${zoneLabel(at ? [at] : [], now)}`;
  };
  const start = startBounds(now);
  const end = endBounds(form, now);

  return (
    <>
      <Field
        label="Starts"
        error={errors.start}
        hint={
          startLocked ? "It has started, so the start can't change." : undefined
        }
      >
        <DateTimeField
          id={ids.start}
          value={form.start}
          min={start.min}
          max={start.max}
          readOnly={locked || startLocked}
          note={zoneAt(form.start)}
          onChange={(value) => onChange(withEventField(form, "start", value))}
          onOpenChange={openChange("start")}
        />
      </Field>
      {form.hasEnd ? (
        <Field
          label="Ends"
          error={errors.end}
          counter={
            <button
              type="button"
              className="icon-button event-remove-end"
              aria-label="Remove end time"
              title="Remove end time"
              disabled={locked}
              onClick={() => {
                setFocusNext(ids.addEnd);
                onChange(withEnd(form, false));
              }}
            >
              <CloseIcon />
            </button>
          }
        >
          <DateTimeField
            id={ids.end}
            value={form.end}
            min={end.min}
            max={end.max}
            readOnly={locked}
            note={zoneAt(form.end || form.start)}
            onChange={(value) => onChange(withEventField(form, "end", value))}
            onOpenChange={openChange("end")}
          />
        </Field>
      ) : (
        <div className="event-add-end-group">
          <button
            type="button"
            id={ids.addEnd}
            className="chip event-add-end"
            disabled={locked}
            aria-describedby={errors.end ? `${ids.addEnd}-error` : undefined}
            onClick={() => {
              setFocusNext(ids.end);
              onChange(withEnd(form, true));
            }}
          >
            <PlusIcon />
            Add an end time
          </button>
          {errors.end && (
            <p
              className="error field-error"
              id={`${ids.addEnd}-error`}
              role="alert"
            >
              {errors.end}
            </p>
          )}
        </div>
      )}
    </>
  );
}
