import { badgeCount } from "@stoop/core/unreads";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { ChevronRightIcon } from "../../components/Icons";
import { type Theme, tokens, useTheme } from "../../theme";

// A setting on the You tab: its name, its value (none when empty) or a
// count in a pill (none at zero), and a chevron. With no onPress it only
// shows, until the screen it opens is built.
export default function SettingRow({
  label,
  value = "",
  count = 0,
  divided,
  danger,
  testID,
  onPress,
}: {
  label: string;
  value?: string;
  // How many wait there, in the pill a server's count has (ServerEntry).
  count?: number;
  // A line above it, for any row but a group's first.
  divided?: boolean;
  // The label in the danger colour, for a row that ends something.
  danger?: boolean;
  testID?: string;
  onPress?: () => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const shown = count > 0 ? badgeCount(count) : value;
  const read = shown ? `${label}, ${shown}` : label;
  const content = (
    <>
      <Text style={[styles.label, danger && styles.danger]}>{label}</Text>
      {value !== "" && <Text style={styles.value}>{value}</Text>}
      {count > 0 && (
        <View style={styles.badge}>
          <Text style={styles.badgeText}>{badgeCount(count)}</Text>
        </View>
      )}
      <ChevronRightIcon color={theme.textMuted} />
    </>
  );

  if (!onPress) {
    return (
      <View accessible accessibilityLabel={read} testID={testID} style={[styles.row, divided && styles.divided]}>
        {content}
      </View>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={read}
      testID={testID}
      onPress={onPress}
      style={({ pressed }) => [styles.row, divided && styles.divided, pressed && styles.pressed]}
    >
      {content}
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
      paddingHorizontal: 14,
    },
    divided: {
      borderTopWidth: 1,
      borderTopColor: theme.border,
    },
    pressed: {
      backgroundColor: theme.hover,
    },
    label: {
      flex: 1,
      color: theme.text,
      fontSize: tokens.textBody,
    },
    danger: {
      color: theme.danger,
    },
    value: {
      color: theme.textMuted,
      fontSize: tokens.textBody,
    },
    badge: {
      minWidth: 22,
      height: 22,
      paddingHorizontal: 7,
      borderRadius: tokens.radiusPill,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.accent,
    },
    badgeText: {
      color: theme.onAccent,
      fontSize: tokens.textSm,
      fontWeight: "700",
    },
  });
}
