import { EventResponse } from "@stoop/gen/stoop/chat/v1/message_pb";
import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { CalendarIcon, CheckIcon, ExternalIcon, SpeakerIcon } from "../../components/Icons";
import { type Theme, tokens, useTheme } from "../../theme";
import type { ShownPlace } from "./eventPlace";

// The buttons under an event's card (EventCard) while it takes answers:
// while it is happening, a full-width "Join {room}" for a voice room the
// reader can join, or "Open link" for a link; then Going and Can't go,
// the reader's own answer on and ticked, and Add to calendar. A press on
// an answer is the card's (onAnswer): pressing the one the reader has
// takes it back. Nothing is shown ahead of the server: the pressed
// button's edge goes dashed while the answer is out, and the card takes
// no other answer meanwhile.
export default function EventButtons({
  live,
  place,
  mine,
  pending,
  onAnswer,
  onJoin,
  onOpenLink,
  onAddToCalendar,
  onLongPress,
}: {
  live: boolean;
  place: ShownPlace;
  // The reader's own answer.
  mine: EventResponse;
  // The button pressed whose answer is out, or null.
  pending: EventResponse | null;
  // None where nothing can be written: then no Going or Can't go.
  onAnswer?: (pressed: EventResponse) => void;
  onJoin?: () => void;
  onOpenLink?: () => void;
  onAddToCalendar?: () => void;
  onLongPress?: () => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const main =
    live && place.kind === "room" && onJoin
      ? { label: `Join ${place.room.name}`, icon: <SpeakerIcon color={theme.onAccent} size={18} />, onPress: onJoin }
      : live && place.kind === "link" && onOpenLink
        ? { label: "Open link", icon: <ExternalIcon color={theme.onAccent} size={18} />, onPress: onOpenLink }
        : null;
  const answer = (response: EventResponse, label: string): ReactNode => {
    const on = mine === response;
    const out = pending === response;
    return (
      <Pressable
        key={label}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ selected: on, disabled: pending !== null, busy: out }}
        onPress={() => {
          if (pending === null) onAnswer?.(response);
        }}
        onLongPress={onLongPress}
        style={({ pressed }) => [
          styles.chip,
          on && styles.chipOn,
          out && styles.chipPending,
          pressed && pending === null && styles.chipPressed,
        ]}
      >
        {on && <CheckIcon color={theme.text} size={14} />}
        <Text style={styles.chipText}>{label}</Text>
      </Pressable>
    );
  };

  return (
    <>
      {main && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={main.label}
          onPress={main.onPress}
          onLongPress={onLongPress}
          style={({ pressed }) => [styles.main, pressed && styles.mainPressed]}
        >
          {main.icon}
          <Text style={styles.mainText}>{main.label}</Text>
        </Pressable>
      )}
      <View style={styles.chips}>
        {onAnswer && answer(EventResponse.GOING, "Going")}
        {onAnswer && answer(EventResponse.NOT_GOING, "Can't go")}
        {onAddToCalendar && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Add to calendar"
            onPress={onAddToCalendar}
            onLongPress={onLongPress}
            style={({ pressed }) => [styles.chip, pressed && styles.chipPressed]}
          >
            <CalendarIcon color={theme.text} size={14} />
            <Text style={styles.chipText}>Add to calendar</Text>
          </Pressable>
        )}
      </View>
    </>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    main: {
      minHeight: 48,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      paddingHorizontal: 16,
      borderRadius: tokens.radiusLg,
      backgroundColor: theme.accent,
    },
    mainPressed: {
      opacity: 0.85,
    },
    mainText: {
      flexShrink: 1,
      color: theme.onAccent,
      fontSize: 16,
      fontWeight: "600",
    },
    chips: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
    },
    chip: {
      minHeight: 44,
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 16,
      borderWidth: 1,
      // Said outright: Android keeps a dashed edge once the pending style
      // that set it is gone.
      borderStyle: "solid",
      borderColor: theme.border,
      borderRadius: tokens.radiusPill,
      backgroundColor: theme.raised,
    },
    chipOn: {
      borderColor: theme.accent,
      backgroundColor: theme.accentSoft,
    },
    // Pressed, and the server has yet to answer.
    chipPending: {
      borderStyle: "dashed",
      borderColor: theme.accent,
    },
    chipPressed: {
      backgroundColor: theme.hover,
    },
    chipText: {
      color: theme.text,
      fontSize: tokens.textUi,
    },
  });
}
