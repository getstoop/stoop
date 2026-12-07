import { Pressable, StyleSheet, Text, View } from "react-native";
import { ChevronRightIcon, ExternalIcon } from "../../components/Icons";
import { type Theme, tokens, useTheme } from "../../theme";

// A row on About: its name, a line under it or a value beside it, and
// what a tap does, shown at its end: a chevron for a screen of the
// app's, the leaving mark for a page in the browser. With no onPress it
// only shows.
export default function AboutRow({
  label,
  detail,
  value,
  leaves,
  divided,
  testID,
  onPress,
}: {
  label: string;
  detail?: string;
  value?: string;
  // The tap opens the browser.
  leaves?: boolean;
  // A line above it, for any row but a group's first.
  divided?: boolean;
  testID?: string;
  onPress?: () => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const read = [label, detail, value].filter(Boolean).join(", ");
  const content = (
    <>
      <View style={styles.text}>
        <Text style={styles.label}>{label}</Text>
        {!!detail && <Text style={styles.detail}>{detail}</Text>}
      </View>
      {!!value && <Text style={styles.value}>{value}</Text>}
      {onPress && (leaves ? <ExternalIcon color={theme.textMuted} /> : <ChevronRightIcon color={theme.textMuted} />)}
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
      accessibilityRole={leaves ? "link" : "button"}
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
      paddingVertical: 8,
      paddingHorizontal: 14,
    },
    divided: {
      borderTopWidth: 1,
      borderTopColor: theme.border,
    },
    pressed: {
      backgroundColor: theme.hover,
    },
    text: {
      flex: 1,
      gap: 2,
    },
    label: {
      color: theme.text,
      fontSize: tokens.textBody,
    },
    detail: {
      color: theme.textMuted,
      fontSize: tokens.textUi,
    },
    value: {
      color: theme.textMuted,
      fontSize: tokens.textBody,
    },
  });
}
