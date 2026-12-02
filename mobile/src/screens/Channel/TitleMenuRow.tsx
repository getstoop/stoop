import { isLiquidGlassAvailable } from "expo-glass-effect";
import type { ReactNode } from "react";
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text } from "react-native";
import { ChevronRightIcon } from "../../components/Icons";
import { type Theme, tokens, useTheme } from "../../theme";

// A row in a title menu's card, under its buttons: an icon, its words,
// a count where it has one and a chevron where a press goes somewhere,
// the card's width across under a hairline. A row with nothing to do
// yet (no `onPress`), or `disabled` for now, is drawn as the others,
// takes no press and is announced as dimmed. One waiting on the server
// (`busy`) takes none either, and turns a spinner at its end.
export default function TitleMenuRow({
  words,
  label,
  icon,
  count,
  chevron = false,
  danger = false,
  busy = false,
  disabled = false,
  onPress,
  testID,
}: {
  words: string;
  // For a screen reader, where the words alone don't say it.
  label?: string;
  icon: ReactNode;
  count?: number;
  chevron?: boolean;
  // In the danger colour (the icon is the caller's to colour).
  danger?: boolean;
  busy?: boolean;
  disabled?: boolean;
  onPress?: () => void;
  testID?: string;
}) {
  const theme = useTheme();
  const glass = Platform.OS === "ios" && isLiquidGlassAvailable();
  const styles = makeStyles(theme, glass);
  const off = !onPress || busy || disabled;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label ?? words}
      accessibilityState={{ disabled: off, busy }}
      disabled={off}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.down]}
      testID={testID}
    >
      {icon}
      <Text style={[styles.words, danger && styles.danger]} numberOfLines={2}>
        {words}
      </Text>
      {count !== undefined && <Text style={styles.count}>{count}</Text>}
      {busy && <ActivityIndicator size="small" color={danger ? theme.danger : theme.textMuted} />}
      {chevron && <ChevronRightIcon color={theme.textMuted} size={16} />}
    </Pressable>
  );
}

function makeStyles(theme: Theme, glass: boolean) {
  return StyleSheet.create({
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      minHeight: 52,
      paddingHorizontal: 4,
      paddingVertical: 8,
      borderTopWidth: StyleSheet.hairlineWidth,
      // The theme's border is a solid colour, heavy over glass.
      borderTopColor: !glass
        ? theme.border
        : theme.scheme === "dark"
          ? "rgba(255, 255, 255, 0.10)"
          : "rgba(0, 0, 0, 0.07)",
    },
    words: {
      flex: 1,
      color: theme.text,
      // A sheet's row's size (MenuSheet).
      fontSize: 16,
    },
    danger: {
      color: theme.danger,
    },
    count: {
      color: theme.textMuted,
      fontSize: tokens.textBody,
    },
    down: {
      opacity: 0.6,
    },
  });
}
