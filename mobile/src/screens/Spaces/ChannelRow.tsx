import { type Channel, ChannelPostPolicy } from "@stoop/gen/stoop/chat/v1/channel_pb";
import { Pressable, StyleSheet, Text } from "react-native";
import { type Theme, tokens, useTheme } from "../../theme";
import ChannelMark from "./ChannelMark";
import { type ChannelAction, channelRowActions } from "./channelMenuRules";
import RowMark from "./RowMark";
import { rowBold, rowMark, rowMarkLabel } from "./rowMarkRules";

// One text channel: its mark (ChannelMark), its name, bold while it has
// unread messages, and at its end a mention count or an unread dot
// (RowMark, rowMarkRules). A muted channel is dimmed and shows neither.
// Pressing it opens the channel and a long press its menu (ChannelMenu),
// whose items a screen reader is given as the row's own actions. Drawn
// as that menu's card, it takes neither.
export default function ChannelRow({
  channel,
  spaceMuted,
  onPress,
  onLongPress,
  onAction,
}: {
  channel: Channel;
  spaceMuted: boolean;
  onPress?: () => void;
  onLongPress?: () => void;
  onAction?: (action: ChannelAction) => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const mark = rowMark(channel, spaceMuted);
  const announcement = channel.postPolicy === ChannelPostPolicy.ADMINS;

  const label = [
    channel.name,
    channel.private ? "private" : announcement ? "announcements" : null,
    rowMarkLabel(mark, channel),
  ]
    .filter(Boolean)
    .join(", ");

  return (
    <Pressable
      accessibilityRole={onPress ? "button" : undefined}
      accessibilityLabel={label}
      accessibilityActions={onAction && channelRowActions(channel, spaceMuted)}
      onAccessibilityAction={(event) => onAction?.(event.nativeEvent.actionName as ChannelAction)}
      onPress={onPress}
      onLongPress={onLongPress}
      style={({ pressed }) => [styles.row, channel.muted && styles.muted, pressed && styles.pressed]}
    >
      <ChannelMark channel={channel} />
      <Text style={[styles.name, rowBold(mark) && styles.bold]} numberOfLines={1}>
        {channel.name}
      </Text>
      <RowMark mark={mark} mentions={channel.alertCount} />
    </Pressable>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      minHeight: 48,
      paddingHorizontal: 12,
      borderRadius: tokens.radiusMd,
    },
    muted: {
      opacity: 0.5,
    },
    pressed: {
      backgroundColor: theme.hover,
    },
    name: {
      flex: 1,
      color: theme.textMuted,
      fontSize: tokens.textBody,
    },
    bold: {
      color: theme.text,
      fontWeight: "700",
    },
  });
}
