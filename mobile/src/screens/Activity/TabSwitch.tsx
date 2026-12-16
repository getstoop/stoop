import { badgeCount } from "@stoop/core/unreads";
import { ActivityTab } from "@stoop/gen/stoop/chat/v1/activity_pb";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { type Theme, tokens, useTheme } from "../../theme";

const TABS = [
  { tab: ActivityTab.FOR_YOU, name: "For you" },
  { tab: ActivityTab.THREADS, name: "Threads" },
] as const;

// For you and Threads, as two segments under the title, the open one
// raised; each with its count of unread items, hidden at none. A screen
// reader hears tabs, a count as "N new".
export default function TabSwitch({
  tab,
  counts,
  onChange,
}: {
  tab: ActivityTab;
  counts: { forYou: number; threads: number };
  onChange: (tab: ActivityTab) => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  return (
    <View style={styles.switch} accessibilityRole="tablist">
      {TABS.map(({ tab: each, name }) => {
        const on = each === tab;
        const count = each === ActivityTab.THREADS ? counts.threads : counts.forYou;
        return (
          <Pressable
            key={each}
            accessibilityRole="tab"
            accessibilityLabel={count > 0 ? `${name}, ${badgeCount(count)} new` : name}
            accessibilityState={{ selected: on }}
            testID={each === ActivityTab.THREADS ? "activity-tab-threads" : "activity-tab-for-you"}
            onPress={() => onChange(each)}
            style={[styles.segment, on && styles.on]}
          >
            <Text style={[styles.name, on && styles.nameOn]}>{name}</Text>
            {count > 0 && (
              <View style={styles.count}>
                <Text style={styles.countText}>{badgeCount(count)}</Text>
              </View>
            )}
          </Pressable>
        );
      })}
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    switch: {
      flexDirection: "row",
      gap: 2,
      marginHorizontal: 16,
      marginBottom: 6,
      padding: 2,
      borderRadius: tokens.radiusMd,
      backgroundColor: theme.panel,
    },
    segment: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      minHeight: 36,
      borderRadius: tokens.radius,
    },
    on: {
      backgroundColor: theme.raised,
    },
    name: {
      color: theme.textMuted,
      fontSize: tokens.textBody,
      fontWeight: "600",
    },
    nameOn: {
      color: theme.text,
    },
    count: {
      minWidth: 18,
      height: 18,
      paddingHorizontal: 5,
      borderRadius: tokens.radiusPill,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.danger,
    },
    countText: {
      color: theme.onAccent,
      fontSize: tokens.textXs,
      fontWeight: "700",
    },
  });
}
