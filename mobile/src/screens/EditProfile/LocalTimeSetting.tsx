import { timeInZone } from "@stoop/core/dates";
import { StyleSheet, Switch, Text, View } from "react-native";
import { useMinuteClock } from "../../hooks/useMinuteClock";
import { type Theme, tokens, useTheme } from "../../theme";

// The switch for showing what time it is for the person on their profile,
// as web's editor has it. The zone is the phone's own report, never typed in.
export default function LocalTimeSetting({
  value,
  onValueChange,
}: {
  value: boolean;
  onValueChange: (value: boolean) => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const now = useMinuteClock();
  const note = `Shows what time it is for you on your profile: ${timeInZone(now)} right now.`;
  return (
    <View style={styles.field}>
      <Text style={styles.label}>Local time</Text>
      <View style={styles.row}>
        {/* The switch says the name and the note, so a screen reader hears them once. */}
        <Text style={styles.name} accessibilityElementsHidden importantForAccessibility="no">
          Show my local time
        </Text>
        <Switch
          accessibilityLabel={`Show my local time, ${note}`}
          testID="profile-show-local-time"
          value={value}
          onValueChange={onValueChange}
          trackColor={{ false: theme.raised, true: theme.accent }}
          ios_backgroundColor={theme.raised}
          thumbColor={theme.onAccent}
        />
      </View>
      <Text style={styles.note} accessibilityElementsHidden importantForAccessibility="no">
        {note}
      </Text>
    </View>
  );
}

// The label, box and note of a profile field (Field.tsx).
function makeStyles(theme: Theme) {
  return StyleSheet.create({
    field: {
      gap: 6,
    },
    label: {
      marginHorizontal: 4,
      color: theme.text,
      fontSize: tokens.textUi,
      fontWeight: "600",
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      minHeight: 44,
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderWidth: 1,
      borderColor: theme.border,
      borderRadius: tokens.radiusMd,
      backgroundColor: theme.panel,
    },
    name: {
      flex: 1,
      color: theme.text,
      fontSize: tokens.textBody,
    },
    note: {
      marginHorizontal: 4,
      color: theme.textMuted,
      fontSize: tokens.textSm,
      lineHeight: tokens.textSm * tokens.leadingUi,
    },
  });
}
