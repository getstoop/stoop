import { timestampDate } from "@bufbuild/protobuf/wkt";
import type { VoiceRooms } from "@stoop/core/channelHeader";
import { type EventState, eventState, scheduledEventOf } from "@stoop/core/scheduledEvents";
import type { Channel } from "@stoop/gen/stoop/chat/v1/channel_pb";
import type { EventResponse, Message } from "@stoop/gen/stoop/chat/v1/message_pb";
import { memo } from "react";
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { authorName } from "../../api/authors";
import Avatar from "../../components/Avatar";
import { EventIcon, PinIcon } from "../../components/Icons";
import { useMinuteClock } from "../../hooks/useMinuteClock";
import { type Theme, tokens, useTheme } from "../../theme";
import BlockedTag from "./BlockedTag";
import EventCard from "./EventCard";
import { shownPlace } from "./eventPlace";
import { messageTime } from "./messageTime";
import { usePendingAnswer } from "./pendingAnswers";

const AVATAR = 36;
const GAP = 10;
// One line of the title, at the system's default text size.
const LINE = 21;
// The screen reader's way to the menu a long press opens (EventMenu).
const MENU_ACTION = { name: "longpress", label: "Event actions" };

const BADGE: Record<EventState, string> = {
  upcoming: "Event",
  live: "Happening now",
  ended: "Ended",
  cancelled: "Cancelled",
};

// An event in the channel (docs/architecture/messaging.md → Events), drawn
// as a poll is (PollRow): its author's face, name and time as a
// message's, the title under them after a calendar with a tick and a
// badge for where it stands (Event, Happening now, Ended, Cancelled,
// struck through), and the card across the row's whole width under that
// (EventCard). Where it stands is worked out from the minute clock, so
// the card turns to Happening now, and to Ended, as the minute does. The
// place's voice room is named from the space's rooms the header holds
// (`rooms`), joined while it is happening and voice is on (`voiceOn`).
// An event always heads its own group. A long press opens its menu
// (EventMenu); a screen reader reaches it from the title, which is one
// element with an Event actions action. On the menu's card (`card`) it
// takes no tap and its time carries its day. A row a jump landed on
// (`flashed`) is ringed for a moment. A card by someone the reader
// blocked, once they opened it (`opened`), says "Blocked" after its time.
export default memo(function EventRow({
  message,
  myUserId,
  origin,
  token,
  rooms,
  voiceOn,
  card = false,
  flashed = false,
  opened = false,
  onAnswer,
  onJoin,
  onOpenLink,
  onOpenAddress,
  onAddToCalendar,
  onLongPress,
}: {
  message: Message;
  myUserId: string;
  origin: string;
  token: string;
  rooms: VoiceRooms;
  voiceOn: boolean;
  card?: boolean;
  flashed?: boolean;
  // By someone the reader blocked, and opened by the reader.
  opened?: boolean;
  onAnswer?: (message: Message, pressed: EventResponse) => void;
  onJoin?: (room: Channel) => void;
  onOpenLink?: (url: string) => void;
  onOpenAddress?: (text: string) => void;
  onAddToCalendar?: (message: Message) => void;
  onLongPress?: (message: Message) => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const { fontScale } = useWindowDimensions();
  const now = useMinuteClock();
  const pending = usePendingAnswer(message.id);
  const event = scheduledEventOf(message);
  if (!event) return null;
  const state = eventState(event, now);
  const place = shownPlace(event, rooms, voiceOn);
  const author = message.author;
  const name = authorName(author);
  const created = message.createdAt ? timestampDate(message.createdAt) : undefined;
  const hold = onLongPress && (() => onLongPress(message));
  const room = place.kind === "room" ? place.room : undefined;

  return (
    <Pressable
      onLongPress={hold}
      // Not one element: the title, the place and the buttons are read
      // apart, and the buttons are controls.
      accessible={false}
      accessibilityLabel={flashed ? "Found message" : undefined}
      testID={flashed ? "focus-target" : undefined}
      style={({ pressed }) => [
        card ? styles.card : styles.row,
        flashed && !card && styles.flashed,
        pressed && !!hold && styles.pressed,
      ]}
    >
      {message.pinned && !card && (
        <View style={styles.pinned}>
          <PinIcon color={theme.textMuted} size={12} />
          <Text style={styles.muted}>Pinned</Text>
        </View>
      )}
      <View style={styles.lead}>
        <Avatar name={name} fileId={author?.avatarFileId ?? ""} origin={origin} token={token} size={AVATAR} />
        <View style={styles.main}>
          <View style={styles.byline}>
            <Text style={styles.name} numberOfLines={1}>
              {name}
              {author?.deleted && <Text style={styles.mutedName}> (deleted)</Text>}
            </Text>
            {created && <Text style={styles.time}>{messageTime(created, card)}</Text>}
            {opened && !card && <BlockedTag />}
          </View>
          <View
            style={styles.head}
            accessible
            accessibilityRole="header"
            accessibilityLabel={`${BADGE[state]}: ${event.title}`}
            accessibilityHint={hold ? "Has an Event actions action" : undefined}
            accessibilityActions={hold ? [MENU_ACTION] : undefined}
            onAccessibilityAction={
              hold
                ? (action) => {
                    if (action.nativeEvent.actionName === MENU_ACTION.name) hold();
                  }
                : undefined
            }
          >
            <View style={[styles.glyph, { height: LINE * fontScale }]}>
              <EventIcon color={theme.textMuted} size={18} />
            </View>
            <Text style={[styles.title, state === "cancelled" && styles.titleCancelled]}>{event.title}</Text>
            <View style={[styles.state, state === "live" && styles.stateLive]}>
              <Text style={styles.stateText}>{BADGE[state]}</Text>
            </View>
          </View>
        </View>
      </View>
      <EventCard
        event={event}
        state={state}
        place={place}
        now={now}
        myUserId={myUserId}
        origin={origin}
        token={token}
        card={card}
        pending={pending}
        onAnswer={onAnswer && ((pressed) => onAnswer(message, pressed))}
        onJoin={onJoin && room ? () => onJoin(room) : undefined}
        onOpenLink={onOpenLink}
        onOpenAddress={onOpenAddress}
        onAddToCalendar={onAddToCalendar && (() => onAddToCalendar(message))}
        onLongPress={hold}
      />
    </Pressable>
  );
});

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    // A message row's insets (MessageRow), so the avatar lines up.
    row: {
      marginHorizontal: 8,
      paddingHorizontal: 8,
      paddingTop: 3,
      paddingBottom: 6,
      borderRadius: tokens.radiusMd,
    },
    // The menu's card: a message card's 12 all round.
    card: {
      paddingHorizontal: 12,
      paddingTop: 4,
      paddingBottom: 12,
    },
    flashed: {
      backgroundColor: theme.panel,
      boxShadow: `inset 0 0 0 1.5px ${theme.accent}`,
    },
    pressed: {
      backgroundColor: theme.hover,
    },
    pinned: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      paddingTop: 8,
      paddingLeft: AVATAR + GAP,
    },
    lead: {
      flexDirection: "row",
      gap: GAP,
      paddingTop: 8,
    },
    main: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    byline: {
      flexDirection: "row",
      alignItems: "baseline",
      gap: 8,
    },
    name: {
      flexShrink: 1,
      color: theme.text,
      fontSize: tokens.textBody,
      fontWeight: "700",
    },
    mutedName: {
      color: theme.textMuted,
      fontWeight: "400",
    },
    muted: {
      color: theme.textMuted,
      fontSize: tokens.textSm,
    },
    time: {
      color: theme.textMuted,
      fontSize: tokens.textSm,
    },
    head: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 8,
    },
    glyph: {
      justifyContent: "center",
    },
    title: {
      flex: 1,
      minWidth: 0,
      color: theme.text,
      fontSize: tokens.textBody,
      fontWeight: "600",
      lineHeight: LINE,
    },
    titleCancelled: {
      color: theme.textMuted,
      textDecorationLine: "line-through",
    },
    state: {
      marginTop: 1,
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: tokens.radiusPill,
      backgroundColor: theme.raised,
    },
    stateLive: {
      backgroundColor: theme.okSoft,
    },
    stateText: {
      color: theme.text,
      fontSize: tokens.textXs,
      fontWeight: "600",
      letterSpacing: 0.66,
      textTransform: "uppercase",
    },
  });
}
