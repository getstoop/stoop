import { timeInZone } from "@stoop/core/dates";
import { StyleSheet, Text, View } from "react-native";
import { ClockIcon } from "../../components/Icons";
import { useMinuteClock } from "../../hooks/useMinuteClock";
import { tokens, useTheme } from "../../theme";

// What time it is for them; nothing without a zone (their switch is off).
export default function LocalTime({ timeZone }: { timeZone: string }) {
  const theme = useTheme();
  const now = useMinuteClock();
  const time = timeZone ? timeInZone(now, timeZone) : "";
  if (!time) return null;
  return (
    <View style={styles.row}>
      <ClockIcon color={theme.textMuted} size={14} />
      <Text style={[styles.words, { color: theme.textMuted }]}>{time} local time</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  words: {
    flexShrink: 1,
    fontSize: tokens.textBody,
  },
});
