import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text } from "react-native";
import { ChevronRightIcon } from "../../components/Icons";
import { type Theme, tokens, useTheme } from "../../theme";

// A row of the channel's title menu that leaves for a screen of its own
// (ChannelTitleMenu: Pinned messages, Members), ruled off from what is
// over it as a sheet's rows are: an icon, the words, how many once that
// is known, and a chevron. The same height with the number or without.
export default function TitleMenuRow({
  icon,
  words,
  count,
  label,
  onPress,
  testID,
}: {
  icon: ReactNode;
  words: string;
  count?: number;
  // For a screen reader: the words with the count.
  label: string;
  onPress: () => void;
  testID: string;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.down]}
      testID={testID}
    >
      {icon}
      <Text style={styles.words} numberOfLines={1}>
        {words}
      </Text>
      {count !== undefined && <Text style={styles.count}>{count}</Text>}
      <ChevronRightIcon color={theme.textMuted} size={18} />
    </Pressable>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      minHeight: 52,
      paddingHorizontal: 4,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.border,
    },
    words: {
      flex: 1,
      color: theme.text,
      fontSize: 16,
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
