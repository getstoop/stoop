import type { Channel } from "@stoop/gen/stoop/chat/v1/channel_pb";
import { useState } from "react";
import { Keyboard, Pressable, StyleSheet, Text, View } from "react-native";
import { CheckIcon, ChevronDownIcon, ChevronUpIcon, SpeakerIcon } from "../../components/Icons";
import { type Theme, tokens, useTheme } from "../../theme";

// The voice room an event is in (EventPlaceFields): a field naming the
// room chosen, which opens the rooms the event may use (core/eventForm
// eventRooms) as a list under it, the chosen one ticked; a pick closes
// it. With no room to use it says so. A screen reader hears the field as
// a button that expands, and the list as radio buttons.
export default function EventRoomPicker({
  rooms,
  value,
  error,
  locked,
  onChange,
  onOpen,
}: {
  rooms: readonly Channel[];
  // The room chosen, by id; "" for none.
  value: string;
  error: string | null;
  locked: boolean;
  onChange: (roomId: string) => void;
  // The list opened, for the form to bring it into view.
  onOpen: () => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const [open, setOpen] = useState(false);
  const chosen = rooms.find((room) => room.id === value);

  if (rooms.length === 0) {
    return (
      <View style={styles.wrap}>
        <Text style={styles.hint}>No voice room can be used for an event here.</Text>
        {error && (
          <Text style={styles.error} accessibilityRole="alert">
            {error}
          </Text>
        )}
      </View>
    );
  }

  return (
    <View style={styles.wrap}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Voice room, ${chosen?.name ?? "not picked"}`}
        accessibilityState={{ disabled: locked, expanded: open }}
        disabled={locked}
        testID="event-room"
        onPress={() => {
          Keyboard.dismiss();
          setOpen(!open);
          if (!open) onOpen();
        }}
        style={[styles.field, open && styles.fieldOpen, !!error && styles.fieldBad]}
      >
        <SpeakerIcon color={theme.textMuted} />
        <Text style={[styles.value, !chosen && styles.placeholder]} numberOfLines={1}>
          {chosen?.name ?? "Pick a voice room"}
        </Text>
        {open ? <ChevronUpIcon color={theme.textMuted} /> : <ChevronDownIcon color={theme.textMuted} />}
      </Pressable>
      {open && !locked && (
        <View style={styles.list} accessibilityRole="radiogroup" accessibilityLabel="Voice room">
          {rooms.map((room) => {
            const on = room.id === value;
            return (
              <Pressable
                key={room.id}
                accessibilityRole="radio"
                accessibilityLabel={room.name}
                accessibilityState={{ checked: on }}
                testID={`event-room-${room.name}`}
                onPress={() => {
                  onChange(room.id);
                  setOpen(false);
                }}
                style={({ pressed }) => [styles.option, pressed && styles.pressed]}
              >
                <Text style={[styles.optionText, on && styles.optionOn]} numberOfLines={1}>
                  {room.name}
                </Text>
                {on && <CheckIcon color={theme.accent} size={16} />}
              </Pressable>
            );
          })}
        </View>
      )}
      {error && (
        <Text style={styles.error} accessibilityRole="alert">
          {error}
        </Text>
      )}
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    wrap: {
      gap: 6,
    },
    field: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      minHeight: 48,
      paddingHorizontal: 12,
      borderRadius: tokens.radiusLg,
      borderWidth: 1,
      borderColor: theme.border,
      backgroundColor: theme.surface,
    },
    fieldOpen: {
      borderColor: theme.accent,
    },
    fieldBad: {
      borderColor: theme.danger,
    },
    value: {
      flex: 1,
      color: theme.text,
      fontSize: 16,
    },
    placeholder: {
      color: theme.textMuted,
    },
    list: {
      paddingVertical: 4,
      borderRadius: tokens.radiusLg,
      borderWidth: 1,
      borderColor: theme.border,
      backgroundColor: theme.surface,
    },
    option: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      minHeight: 44,
      paddingHorizontal: 12,
    },
    pressed: {
      backgroundColor: theme.hover,
    },
    optionText: {
      flex: 1,
      color: theme.text,
      fontSize: 16,
    },
    optionOn: {
      fontWeight: "600",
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
