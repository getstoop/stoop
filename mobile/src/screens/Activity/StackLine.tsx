import { timestampDate } from "@bufbuild/protobuf/wkt";
import { activityTime } from "@stoop/core/activity";
import type { ActivityCard, ActivityItem } from "@stoop/gen/stoop/chat/v1/activity_pb";
import { memo } from "react";
import { Pressable, StyleSheet, Text } from "react-native";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";
import { type Theme, tokens, useTheme } from "../../theme";
import { kindWord } from "./cards";
import ItemText from "./ItemText";
import KindGlyph from "./KindGlyph";
import { useTap } from "./useTap";

// One line of an open stack, under its card: the item's kind, its words
// and when. A press opens the channel at that message (onPress); a swipe
// across the line is not a press (useTap). The
// lines fade in as the stack opens and out as it closes, while the list
// makes room (the screen's itemLayoutAnimation); the system's Reduce
// Motion turns both off.
export default memo(function StackLine({
  card,
  item,
  handle,
  onPress,
}: {
  card: ActivityCard;
  item: ActivityItem;
  handle: string;
  onPress: (card: ActivityCard, item: ActivityItem) => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const when = item.createdAt ? activityTime(timestampDate(item.createdAt), true) : "";
  const unread = !item.readAt;
  const tap = useTap(() => onPress(card, item));
  return (
    <Animated.View entering={FadeIn.duration(tokens.dur)} exiting={FadeOut.duration(tokens.dur)}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[kindWord(card, item), item.preview, when].filter(Boolean).join(", ")}
        onPressIn={tap.onPressIn}
        onPress={tap.onPress}
        style={({ pressed }) => [styles.line, unread ? styles.unread : styles.read, pressed && styles.pressed]}
      >
        <KindGlyph card={card} item={item} unread={unread} />
        <ItemText item={item} handle={handle} />
        <Text style={styles.time}>{when}</Text>
      </Pressable>
    </Animated.View>
  );
});

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    line: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      minHeight: 44,
      marginLeft: 16,
      // The gap under every line is the cards' own (the screen's 6 under
      // each card), so the head, each line and the next card sit evenly.
      marginBottom: 6,
      paddingHorizontal: 10,
      borderRadius: tokens.radiusMd,
      borderWidth: 1,
    },
    // As the cards: a new line's border is the stronger one.
    unread: {
      borderColor: theme.textMuted,
      backgroundColor: theme.panel,
    },
    read: {
      borderColor: theme.border,
      backgroundColor: theme.surface,
    },
    pressed: {
      backgroundColor: theme.hover,
    },
    time: {
      marginLeft: "auto",
      flexShrink: 0,
      color: theme.textMuted,
      fontSize: tokens.textSm,
    },
  });
}
