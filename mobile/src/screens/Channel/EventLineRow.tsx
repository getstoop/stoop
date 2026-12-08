import { timestampDate } from "@bufbuild/protobuf/wkt";
import type { VoiceRooms } from "@stoop/core/channelHeader";
import {
  type EventLinePart,
  type EventNews,
  eventLine,
  eventLineText,
  startLineLive,
  startLineRoomId,
} from "@stoop/core/eventLines";
import type { Channel } from "@stoop/gen/stoop/chat/v1/channel_pb";
import type { Message } from "@stoop/gen/stoop/chat/v1/message_pb";
import { memo } from "react";
import { type AccessibilityActionEvent, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { authorName } from "../../api/authors";
import { EventIcon, SpeakerIcon } from "../../components/Icons";
import { useMinuteClock } from "../../hooks/useMinuteClock";
import { type Theme, tokens, useTheme } from "../../theme";
import { messageTime } from "./messageTime";

// The calendar's column, as wide as a message's avatar and its gap
// (MessageRow), so the two line up, as ReminderRow's bell.
const COLUMN = 36;
const GAP = 10;
// The head line's height at the system's default text size, which the
// calendar is centred on.
const HEAD = 20;
// The event's line at a message's size.
const LINE = 21;
const VIEW_ACTION = { name: "view", label: "View event" };
const LINK_ACTION = { name: "link", label: "Open link" };
const MENU_ACTION = { name: "longpress", label: "Delete" };

// An event's start, change or cancel line (docs/architecture/messaging.md
// → Events), at a delivered reminder's size so it is seen, as web's
// EventLineRow: a calendar in the accent where an avatar goes, "Event
// starting", or "Event changed" or "Event cancelled" by whoever did it,
// and the time on the head line; under it at a message's size the event
// in the words core/eventLines gives both apps, with View event, which
// goes to the card while there is one (onJumpTo). A link opens as the
// card's does (onOpenLink). A start line in a voice room the reader can
// join has Join under it while the event is happening (startLineLive,
// from what the screen holds about the event: `news`), which
// opens the room as the card's Join does (onJoin). The room is named
// from the space's rooms the header holds (`rooms`) while voice is on
// (`voiceOn`), as the card names it. It never runs on from the rows
// round it. A long press opens the system row's menu for a moderator
// (onLongPress), and nothing for anyone else. A screen reader hears the
// line as one element, with View event, Open link and Delete as actions
// where there are any; Join is a button of its own.
export default memo(function EventLineRow({
  message,
  rooms,
  voiceOn,
  news,
  flashed = false,
  onJoin,
  onOpenLink,
  onJumpTo,
  onLongPress,
}: {
  message: Message;
  rooms: VoiceRooms;
  voiceOn: boolean;
  // The card and the change lines the screen holds about the event.
  news: EventNews | undefined;
  // A jump landed on it.
  flashed?: boolean;
  onJoin: (room: Channel) => void;
  onOpenLink: (url: string) => void;
  onJumpTo: (messageId: string) => void;
  onLongPress?: (message: Message) => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const { fontScale } = useWindowDimensions();
  const now = useMinuteClock();
  const roomOf = (id: string) => (voiceOn ? rooms.get(id) : undefined);
  const line = eventLine(message, (id) => roomOf(id)?.name, now);
  if (!line) return null;
  const roomId = startLineRoomId(message);
  const room = roomId && startLineLive(message, news, now) ? roomOf(roomId) : undefined;
  const created = message.createdAt ? timestampDate(message.createdAt) : undefined;
  const time = created ? messageTime(created, false) : "";
  const hold = onLongPress && (() => onLongPress(message));
  const cardId = line.cardId;
  const view = cardId ? () => onJumpTo(cardId) : undefined;
  const link = line.body.find((part) => part.kind === "link");
  const actions = [...(view ? [VIEW_ACTION] : []), ...(link ? [LINK_ACTION] : []), ...(hold ? [MENU_ACTION] : [])];
  const act = (event: AccessibilityActionEvent) => {
    if (event.nativeEvent.actionName === "view") view?.();
    if (event.nativeEvent.actionName === "link" && link) onOpenLink(link.url);
    if (event.nativeEvent.actionName === "longpress") hold?.();
  };
  return (
    <Pressable
      onLongPress={hold}
      // Not one element: Join is a button of its own.
      accessible={false}
      testID={flashed ? "focus-target" : `event-line-${message.id}`}
      style={({ pressed }) => [styles.row, flashed && styles.flashed, pressed && !!hold && styles.pressed]}
    >
      <View style={[styles.mark, { height: HEAD * fontScale }]}>
        <EventIcon color={theme.accent} size={22} />
      </View>
      <View style={styles.main}>
        <View
          accessible
          accessibilityLabel={[eventLineText(line), time].filter(Boolean).join(", ")}
          accessibilityHint={actionsHint(actions)}
          accessibilityActions={actions.length > 0 ? actions : undefined}
          onAccessibilityAction={actions.length > 0 ? act : undefined}
          style={styles.words}
        >
          <View style={styles.head}>
            <Text style={styles.what} numberOfLines={2}>
              <Text style={styles.strong}>{line.head}</Text>
              {line.by !== undefined && (
                <>
                  {" by "}
                  <Text style={styles.strong}>{line.by ? authorName(line.by) : "someone"}</Text>
                  {line.by?.deleted && <Text style={styles.deleted}> (deleted)</Text>}
                </>
              )}
            </Text>
            {time !== "" && <Text style={styles.time}>{time}</Text>}
          </View>
          <Text style={styles.event}>
            {line.body.map((part, index) => (
              // Keyed by place: a line's parts never reorder.
              <Part key={index} part={part} styles={styles} onOpenLink={onOpenLink} onLongPress={hold} />
            ))}
            {view && (
              <>
                {"  "}
                <Text style={styles.view} onPress={view} onLongPress={hold ?? ignore}>
                  View event
                </Text>
              </>
            )}
          </Text>
        </View>
        {room && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Join ${room.name}`}
            onPress={() => onJoin(room)}
            onLongPress={hold}
            hitSlop={4}
            style={({ pressed }) => [styles.join, pressed && styles.joinPressed]}
          >
            <SpeakerIcon color={theme.onAccent} size={16} />
            <Text style={styles.joinText} numberOfLines={1}>
              Join {room.name}
            </Text>
          </Pressable>
        )}
      </View>
    </Pressable>
  );
});

// "Has a View event action", or "Has View event and Delete actions".
function actionsHint(actions: { label: string }[]): string | undefined {
  if (actions.length === 0) return undefined;
  if (actions.length === 1) return `Has a ${actions[0].label} action`;
  const labels = actions.map((action) => action.label);
  return `Has ${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]} actions`;
}

// A long press that opens nothing, so a hold on a tap target is not a tap.
const ignore = () => {};

type Styles = ReturnType<typeof makeStyles>;

function Part({
  part,
  styles,
  onOpenLink,
  onLongPress,
}: {
  part: EventLinePart;
  styles: Styles;
  onOpenLink: (url: string) => void;
  onLongPress?: () => void;
}) {
  switch (part.kind) {
    case "text":
      return part.text;
    case "muted":
      return <Text style={styles.muted}>{part.text}</Text>;
    case "strong":
      return <Text style={styles.strong}>{part.text}</Text>;
    case "link":
      return (
        <Text style={styles.link} onPress={() => onOpenLink(part.url)} onLongPress={onLongPress ?? ignore}>
          {part.label}
        </Text>
      );
  }
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    // A delivered reminder's insets (ReminderRow), so the two match.
    row: {
      flexDirection: "row",
      alignItems: "flex-start",
      marginHorizontal: 8,
      paddingHorizontal: 8,
      paddingTop: 11,
      paddingBottom: 3,
      borderRadius: tokens.radiusMd,
    },
    flashed: {
      backgroundColor: theme.panel,
      boxShadow: `inset 0 0 0 1.5px ${theme.accent}`,
    },
    pressed: {
      backgroundColor: theme.hover,
    },
    mark: {
      width: COLUMN,
      marginRight: GAP,
      alignItems: "center",
      justifyContent: "center",
    },
    main: {
      flex: 1,
      minWidth: 0,
      gap: 6,
    },
    words: {
      gap: 2,
    },
    head: {
      flexDirection: "row",
      alignItems: "baseline",
      gap: 8,
      minHeight: HEAD,
    },
    what: {
      flex: 1,
      color: theme.textMuted,
      fontSize: tokens.textUi,
    },
    strong: {
      color: theme.text,
      fontWeight: "600",
    },
    // As a message's author marks a deleted account.
    deleted: {
      fontSize: tokens.textSm,
    },
    time: {
      color: theme.textMuted,
      fontSize: tokens.textSm,
    },
    event: {
      color: theme.text,
      fontSize: tokens.textBody,
      lineHeight: LINE,
    },
    muted: {
      color: theme.textMuted,
    },
    link: {
      color: theme.accent,
    },
    // As a system row's View: muted and underlined.
    view: {
      color: theme.textMuted,
      fontSize: tokens.textSm,
      textDecorationLine: "underline",
    },
    // The card's Join (EventButtons), at the line's size.
    join: {
      alignSelf: "flex-start",
      minHeight: 40,
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 14,
      borderRadius: tokens.radiusMd,
      backgroundColor: theme.accent,
    },
    joinPressed: {
      opacity: 0.85,
    },
    joinText: {
      flexShrink: 1,
      color: theme.onAccent,
      fontSize: tokens.textUi,
      fontWeight: "600",
    },
  });
}
