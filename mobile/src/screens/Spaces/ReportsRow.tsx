import { badgeCount } from "@stoop/core/unreads";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { FlagIcon } from "../../components/Icons";
import { type Theme, tokens, useTheme } from "../../theme";

// The way into a space's open reports (screens/Reports), at the head of
// its channels, as the space mockup has it: a flag, "Reports" and how
// many are open, on the soft accent. Mobile has no Space settings, where
// web keeps them. The pane draws it only for the space's moderators and
// only while a case is open (`Space.openReportCount`, which the server
// fills for a moderator alone): with none open it is gone.
export default function ReportsRow({ count, onPress }: { count: number; onPress: () => void }) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Reports, ${count} open`}
      onPress={onPress}
      testID="reports-row"
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <FlagIcon color={theme.text} size={20} />
      <Text style={styles.name} numberOfLines={1}>
        Reports
      </Text>
      <View style={styles.badge}>
        <Text style={styles.badgeText}>{badgeCount(count)}</Text>
      </View>
    </Pressable>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    // As a channel's row (ChannelRow), filled.
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      minHeight: 48,
      marginBottom: 8,
      paddingHorizontal: 12,
      borderRadius: tokens.radiusMd,
      backgroundColor: theme.accentSoft,
    },
    pressed: {
      opacity: 0.7,
    },
    name: {
      flex: 1,
      color: theme.text,
      fontSize: tokens.textBody,
      fontWeight: "600",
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
