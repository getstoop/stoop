import { ActivityTab } from "@stoop/gen/stoop/chat/v1/activity_pb";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { type BadgeMark, forYouMark, markLabel, threadsMark } from "../../activity/feed";
import type { ActivityFlags } from "../../api/activity";
import { type Theme, tokens, useTheme } from "../../theme";

// What the screen shows: one of the feed's two tabs, or Reactions, which
// is no tab of the feed's.
export type ActivityView = ActivityTab | "reactions";

const TABS = [
  { tab: ActivityTab.FOR_YOU, name: "For you", testID: "activity-tab-for-you" },
  { tab: ActivityTab.THREADS, name: "Threads", testID: "activity-tab-threads" },
  { tab: "reactions", name: "Reactions", testID: "activity-tab-reactions" },
] as const;

// For you, Threads and Reactions, as three segments under the title,
// the open one raised; the first two each with a dot: red when
// something there is for you, the unread dot, in the accent as a voice
// room's Chat wears it (VoiceRoom/ViewSwitch.tsx), when Threads has
// only other new replies (feed.ts forYouMark, threadsMark), nothing
// otherwise. Reactions never has one. A screen reader hears tabs, a dot
// as "Unread messages" (markLabel).
export default function TabSwitch({
  tab,
  flags,
  onChange,
}: {
  tab: ActivityView;
  flags: ActivityFlags;
  onChange: (tab: ActivityView) => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  return (
    <View style={styles.switch} accessibilityRole="tablist">
      {TABS.map(({ tab: each, name, testID }) => {
        const on = each === tab;
        const mark: BadgeMark =
          each === "reactions" ? null : each === ActivityTab.THREADS ? threadsMark(flags) : forYouMark(flags);
        return (
          <Pressable
            key={each}
            accessibilityRole="tab"
            accessibilityLabel={markLabel(name, mark)}
            accessibilityState={{ selected: on }}
            testID={testID}
            onPress={() => onChange(each)}
            style={[styles.segment, on && styles.on]}
          >
            <Text style={[styles.name, on && styles.nameOn]}>{name}</Text>
            {mark && <View style={[styles.dot, mark === "alert" && styles.alert]} />}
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
    // The unread dot, in the accent.
    dot: {
      width: 8,
      height: 8,
      borderRadius: 4,
      backgroundColor: theme.accent,
    },
    alert: {
      backgroundColor: theme.danger,
    },
  });
}
