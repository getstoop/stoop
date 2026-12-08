import { Pressable, StyleSheet, Text, View } from "react-native";
import { LinkIcon, MapPinIcon, SpeakerIcon } from "../../components/Icons";
import { type Theme, tokens, useTheme } from "../../theme";
import type { ShownPlace } from "./eventPlace";

// Where an event is, on its card (EventCard): a voice room's name with
// "voice room" after it, "A private room" for one the reader can't see,
// an in-person place's text after a map pin, which opens the phone's maps
// app on it (onOpenAddress), or a link's address without the scheme in
// the accent, which opens it (onOpenLink). A place cleared when its room
// was deleted says so. On the menu's card nothing here takes a tap.
export default function EventPlaceLine({
  place,
  onOpenAddress,
  onOpenLink,
  onLongPress,
}: {
  place: ShownPlace;
  onOpenAddress?: (text: string) => void;
  onOpenLink?: (url: string) => void;
  onLongPress?: () => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  switch (place.kind) {
    case "room":
      return (
        <View style={styles.line}>
          <SpeakerIcon color={theme.textMuted} size={18} />
          <Text style={styles.text}>{place.room.name}</Text>
          <Text style={styles.kind}>voice room</Text>
        </View>
      );
    case "private":
      return (
        <View style={styles.line}>
          <SpeakerIcon color={theme.textMuted} size={18} />
          <Text style={styles.text}>A private room</Text>
        </View>
      );
    case "address":
      return (
        <Pressable
          disabled={!onOpenAddress}
          accessibilityRole={onOpenAddress ? "link" : undefined}
          accessibilityHint={onOpenAddress ? "Opens it in maps" : undefined}
          onPress={() => onOpenAddress?.(place.text)}
          onLongPress={onLongPress}
          style={({ pressed }) => [styles.line, pressed && styles.pressed]}
        >
          <MapPinIcon color={theme.textMuted} size={18} />
          <Text style={styles.text}>{place.text}</Text>
        </Pressable>
      );
    case "link":
      return (
        <Pressable
          disabled={!onOpenLink}
          accessibilityRole={onOpenLink ? "link" : undefined}
          onPress={() => onOpenLink?.(place.url)}
          onLongPress={onLongPress}
          style={({ pressed }) => [styles.line, pressed && styles.pressed]}
        >
          <LinkIcon color={theme.textMuted} size={18} />
          <Text style={[styles.text, onOpenLink && styles.link]} numberOfLines={1}>
            {place.label}
          </Text>
        </Pressable>
      );
    case "none":
      return (
        <View style={styles.line}>
          <MapPinIcon color={theme.textMuted} size={18} />
          <Text style={styles.kind}>No place set</Text>
        </View>
      );
  }
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    line: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      borderRadius: tokens.radius,
    },
    pressed: {
      backgroundColor: theme.hover,
    },
    text: {
      flexShrink: 1,
      color: theme.text,
      fontSize: tokens.textBody,
    },
    link: {
      color: theme.accent,
    },
    kind: {
      color: theme.textMuted,
      fontSize: tokens.textSm,
    },
  });
}
