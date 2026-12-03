import { isLiquidGlassAvailable } from "expo-glass-effect";
import type { ReactNode } from "react";
import { Platform, Pressable, StyleSheet, Text } from "react-native";
import { type Theme, tokens, useTheme } from "../../theme";

// One of the equal buttons in a title menu's row (the channel's Mute,
// Search and Copy link; a conversation's Mute and Copy link): an icon
// and a word or two on the composer's raised fill, each as wide as the
// others in its row.
export default function TitleMenuAction({
  words,
  label,
  icon,
  selected,
  disabled = false,
  busy = false,
  onPress,
}: {
  words: string;
  // For a screen reader, where the words alone don't say it.
  label?: string;
  icon: ReactNode;
  selected?: boolean;
  disabled?: boolean;
  busy?: boolean;
  onPress: () => void;
}) {
  const theme = useTheme();
  const glass = Platform.OS === "ios" && isLiquidGlassAvailable();
  const styles = makeStyles(theme, glass);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label ?? words}
      accessibilityState={{ selected, disabled, busy }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.button, pressed && styles.down, disabled && styles.dim]}
    >
      {icon}
      <Text
        style={styles.words}
        numberOfLines={1}
        maxFontSizeMultiplier={WORDS_SCALE}
        adjustsFontSizeToFit
        minimumFontScale={WORDS_SHRINK}
      >
        {words}
      </Text>
    </Pressable>
  );
}

// How far a button's words grow with the system's text size: three
// share the card's width.
const WORDS_SCALE = 1.2;
// And how far they shrink before they are cut short, on a narrow screen
// at a large text size.
const WORDS_SHRINK = 0.8;

function makeStyles(theme: Theme, glass: boolean) {
  return StyleSheet.create({
    button: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      minHeight: 40,
      paddingHorizontal: 6,
      borderRadius: tokens.radiusPill,
      // The composer's raised fill: on glass a solid one reads as a hole.
      backgroundColor: !glass
        ? theme.raised
        : theme.scheme === "dark"
          ? "rgba(255, 255, 255, 0.10)"
          : "rgba(0, 0, 0, 0.06)",
    },
    words: {
      flexShrink: 1,
      color: theme.text,
      fontSize: tokens.textUi,
      fontWeight: "600",
    },
    down: {
      opacity: 0.6,
    },
    dim: {
      opacity: tokens.disabled,
    },
  });
}
