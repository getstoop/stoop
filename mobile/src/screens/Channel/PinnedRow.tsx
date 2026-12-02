import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text } from "react-native";
import { listPinnedMessages } from "../../api/pins";
import { ChevronRightIcon, PinIcon } from "../../components/Icons";
import { type Theme, tokens, useTheme } from "../../theme";
import { pinnedRowLabel } from "./titleMenuRules";

// The channel's title menu's Pinned messages row (ChannelTitleMenu),
// ruled off from the buttons over it as a sheet's rows are: a pin, the
// words, how many the channel keeps, and a chevron, since it leaves for
// the channel's Pinned messages screen (screens/Pins). Nothing the
// channel's screen holds says how many, so the row is drawn without
// the number, which is asked for as the menu opens and shown when the
// list answers (none if it doesn't): the card never waits for it, and
// the row is the same height either way.
export default function PinnedRow({
  origin,
  token,
  channelId,
  onPress,
}: {
  origin: string;
  token: string;
  channelId: string;
  onPress: () => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const [count, setCount] = useState<number>();
  useEffect(() => {
    let left = false;
    listPinnedMessages(origin, token, channelId).then(
      (pins) => {
        if (!left) setCount(pins.length);
      },
      () => {},
    );
    return () => {
      left = true;
    };
  }, [origin, token, channelId]);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={pinnedRowLabel(count)}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.down]}
      testID="title-menu-pins"
    >
      <PinIcon color={theme.textMuted} size={22} />
      <Text style={styles.words} numberOfLines={1}>
        Pinned messages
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
