import { parseLocalInput } from "@stoop/core/dates";
import {
  type EventField,
  type EventForm,
  endBounds,
  eventProblemText,
  startBounds,
  withEnd,
  withEventField,
} from "@stoop/core/eventForm";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { CloseIcon, PlusIcon } from "../../components/Icons";
import { type Theme, tokens, useTheme } from "../../theme";
import ReminderDateTime, { type PickerMode } from "./ReminderDateTime";

type TimeField = "start" | "end";

const HOUR_MS = 60 * 60 * 1000;

// When, in the event's form (EventForm), as web's TimeFields: Starts, a
// date and a time on the system's pickers (ReminderDateTime), from today
// to a year ahead; then "Add an end time", or Ends, from the start's day
// to seven days on, with a button that takes it away again. Adding an end
// opens its date's picker at once, on an hour after the start; the
// start's opens only when tapped. Taking the end away from a live event
// that would then already be over says so under Add an end time.
// On iOS one picker is open across the two. A date picked with no time,
// or the other way round, says "Pick a date and a time." once its picker
// is closed (the form's value stays empty until both are). Once an edited
// event has started, its start is shown but locked, and says why.
export default function EventTimeFields({
  form,
  now,
  errors,
  locked,
  startLocked,
  onChange,
  onLeave,
  onPickerShown,
}: {
  form: EventForm;
  // The clock the pickers' bounds are read at.
  now: Date;
  errors: Record<TimeField, string | null>;
  // While the request is out: nothing changes.
  locked: boolean;
  // The event has started: its start cannot change.
  startLocked: boolean;
  onChange: (update: (form: EventForm) => EventForm) => void;
  // A time was picked: its problems are said from then on.
  onLeave: (field: EventField) => void;
  // iOS's picker opened in the sheet, for the form to bring it into view.
  onPickerShown: () => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  // The one iOS picker open, by field.
  const [open, setOpen] = useState<{ field: TimeField; mode: PickerMode } | null>(null);
  // The fields with one of their two parts picked and not the other.
  const [halves, setHalves] = useState<ReadonlySet<TimeField>>(new Set());
  const onHalf = (field: TimeField, half: boolean) =>
    setHalves((current) => {
      if (current.has(field) === half) return current;
      const next = new Set(current);
      if (half) next.add(field);
      else next.delete(field);
      return next;
    });
  const errorOf = (field: TimeField): string | null =>
    halves.has(field) && open?.field !== field ? eventProblemText(field, "invalid") : errors[field];
  const pickerOf = (field: TimeField) => ({
    open: open?.field === field ? open.mode : null,
    onOpen: (mode: PickerMode | null) => setOpen(mode ? { field, mode } : null),
  });
  const boundsOf = (bounds: { min: string; max: string }) => ({
    min: parseLocalInput(bounds.min) ?? now,
    max: parseLocalInput(bounds.max) ?? now,
  });
  const startError = errorOf("start");
  const endError = errorOf("end");
  // What the end's pickers open on: an hour after the start, once there
  // is one, so the end starts on the start's day.
  const start = parseLocalInput(form.start);
  const endDefault = start ? new Date(start.getTime() + HOUR_MS) : undefined;

  return (
    <View style={styles.group}>
      <View style={styles.field}>
        <Text style={styles.label}>Starts</Text>
        <ReminderDateTime
          custom={form.start}
          bounds={boundsOf(startBounds(now))}
          locked={locked || startLocked}
          invalid={!!startError}
          onCustom={(value) => {
            onChange((current) => withEventField(current, "start", value));
            onLeave("start");
          }}
          onPickerShown={onPickerShown}
          onHalf={(half) => onHalf("start", half)}
          testID="event-start"
          name="Starts"
          openAtStart={false}
          picker={pickerOf("start")}
        />
        {startError ? (
          <Text style={styles.error} accessibilityRole="alert">
            {startError}
          </Text>
        ) : startLocked ? (
          <Text style={styles.hint}>It has started, so the start can't change.</Text>
        ) : null}
      </View>
      {form.hasEnd ? (
        <View style={styles.field}>
          <View style={styles.head}>
            <Text style={styles.label}>Ends</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Remove end time"
              accessibilityState={{ disabled: locked }}
              disabled={locked}
              testID="event-remove-end"
              hitSlop={8}
              onPress={() => {
                if (open?.field === "end") setOpen(null);
                onHalf("end", false);
                onChange((current) => withEnd(current, false));
                onLeave("end");
              }}
              style={({ pressed }) => [styles.remove, pressed && styles.pressed]}
            >
              <CloseIcon color={theme.textMuted} size={16} />
              <Text style={styles.removeText}>Remove</Text>
            </Pressable>
          </View>
          <ReminderDateTime
            custom={form.end}
            bounds={boundsOf(endBounds(form, now))}
            locked={locked}
            invalid={!!endError}
            onCustom={(value) => {
              onChange((current) => withEventField(current, "end", value));
              onLeave("end");
            }}
            onPickerShown={onPickerShown}
            onHalf={(half) => onHalf("end", half)}
            testID="event-end"
            name="Ends"
            defaultAt={endDefault}
            picker={pickerOf("end")}
          />
          {endError && (
            <Text style={styles.error} accessibilityRole="alert">
              {endError}
            </Text>
          )}
        </View>
      ) : (
        <View style={styles.field}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Add an end time"
            accessibilityState={{ disabled: locked }}
            disabled={locked}
            testID="event-add-end"
            onPress={() => {
              setOpen(null);
              onChange((current) => withEnd(current, true));
            }}
            style={({ pressed }) => [styles.add, locked && styles.off, pressed && styles.pressed]}
          >
            <PlusIcon color={theme.text} size={18} />
            <Text style={styles.addText}>Add an end time</Text>
          </Pressable>
          {/* Only an edit's "without an end it would be over" lands here. */}
          {endError && (
            <Text style={styles.error} accessibilityRole="alert">
              {endError}
            </Text>
          )}
        </View>
      )}
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    group: {
      gap: 12,
    },
    field: {
      gap: 6,
    },
    head: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    label: {
      color: theme.textMuted,
      fontSize: tokens.textUi,
    },
    remove: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      minHeight: 32,
      paddingHorizontal: 4,
      borderRadius: tokens.radiusMd,
    },
    removeText: {
      color: theme.textMuted,
      fontSize: tokens.textSm,
    },
    add: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      minHeight: 48,
      borderRadius: tokens.radiusLg,
      backgroundColor: theme.raised,
    },
    addText: {
      color: theme.text,
      fontSize: 16,
    },
    pressed: {
      opacity: 0.7,
    },
    off: {
      opacity: tokens.disabled,
    },
    hint: {
      color: theme.textMuted,
      fontSize: tokens.textSm,
    },
    error: {
      color: theme.danger,
      fontSize: tokens.textSm,
    },
  });
}
