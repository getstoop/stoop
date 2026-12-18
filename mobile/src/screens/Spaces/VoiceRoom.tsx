import type { Channel } from "@stoop/gen/stoop/chat/v1/channel_pb";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { voiceNames, voiceRoomLabel } from "../../api/channels";
import { type Theme, tokens, useTheme } from "../../theme";
import ChannelMark from "./ChannelMark";
import { type ChannelAction, channelRowActions } from "./channelMenuRules";
import Face, { type Person } from "./Face";
import RowMark from "./RowMark";
import { rowBold, rowMark, rowMarkLabel } from "./rowMarkRules";

// Faces shown before the names say the rest.
const MAX_FACES = 3;

// One voice room: its name, and while anyone is in it a Live mark, up to
// three of their faces and who they are in one line ("Priya and Theo + 5
// more"). The room this account is in a call in (`here`) is tinted and
// says "You're here" where Live was. people is undefined while the realtime socket isn't connected,
// and the room shows just its name. Its chat is marked at the end of the
// first line as a text channel is (ChannelRow): the name quiet once
// read and bold in the full text colour while
// something is unread, then a mention count or an unread dot (RowMark,
// rowMarkRules), and a muted room dimmed with the muted icon instead.
// Pressing it opens the room (screens/VoiceRoom)
// and a long press its menu (ChannelMenu), whose items a screen reader
// is given as the room's own actions. Drawn as that menu's card, it
// takes neither.
export default function VoiceRoom({
  channel,
  spaceMuted,
  people,
  here = false,
  origin,
  token,
  onPress,
  onLongPress,
  onAction,
}: {
  channel: Channel;
  spaceMuted: boolean;
  people: Person[] | undefined;
  here?: boolean;
  origin: string;
  token: string;
  onPress?: () => void;
  onLongPress?: () => void;
  onAction?: (action: ChannelAction) => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const live = !!people && people.length > 0;
  const names = live ? voiceNames(people.map((person) => person.name)) : "";
  const mark = rowMark(channel, spaceMuted);

  return (
    <Pressable
      style={({ pressed }) => [
        styles.room,
        here && styles.here,
        channel.muted && styles.muted,
        pressed && onPress && styles.pressed,
      ]}
      accessible
      accessibilityRole={onPress ? "button" : undefined}
      accessibilityLabel={voiceRoomLabel(
        channel,
        rowMarkLabel(mark, channel),
        [here && "you're here", live && `${names} in it`].filter(Boolean).join(", "),
      )}
      accessibilityActions={onAction && channelRowActions(channel, spaceMuted)}
      onAccessibilityAction={(event) => onAction?.(event.nativeEvent.actionName as ChannelAction)}
      onPress={onPress}
      onLongPress={onLongPress}
    >
      <View style={styles.line}>
        <ChannelMark channel={channel} />
        <Text style={[styles.name, here && styles.hereName, rowBold(mark) && styles.bold]} numberOfLines={1}>
          {channel.name}
        </Text>
        {(live || here) && (
          <View style={styles.live}>
            <View style={styles.liveDot} />
            <Text style={styles.liveText}>{here ? "You're here" : "Live"}</Text>
          </View>
        )}
        <RowMark mark={mark} mentions={channel.alertCount} />
      </View>
      {live && (
        <View style={styles.people}>
          <View style={styles.faces}>
            {people.slice(0, MAX_FACES).map((person, index) => (
              <Face key={person.userId} person={person} origin={origin} token={token} first={index === 0} />
            ))}
          </View>
          <Text style={styles.names} numberOfLines={1}>
            {names}
          </Text>
        </View>
      )}
    </Pressable>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    room: {
      gap: 6,
      paddingVertical: 12,
      paddingHorizontal: 12,
      borderRadius: tokens.radiusMd,
    },
    here: {
      backgroundColor: theme.okSoft,
    },
    hereName: {
      color: theme.text,
      fontWeight: "600",
    },
    bold: {
      color: theme.text,
      fontWeight: "700",
    },
    muted: {
      opacity: 0.5,
    },
    pressed: {
      backgroundColor: theme.hover,
    },
    line: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      minHeight: 24,
    },
    name: {
      flex: 1,
      color: theme.textMuted,
      fontSize: tokens.textBody,
    },
    live: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    liveDot: {
      width: 8,
      height: 8,
      borderRadius: 4,
      backgroundColor: theme.ok,
    },
    liveText: {
      color: theme.ok,
      fontSize: tokens.textSm,
      fontWeight: "600",
    },
    people: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingLeft: 32,
    },
    faces: {
      flexDirection: "row",
    },
    names: {
      flex: 1,
      color: theme.textMuted,
      fontSize: tokens.textUi,
    },
  });
}
