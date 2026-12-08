import type { VoiceRooms } from "@stoop/core/channelHeader";
import { eventGroupOf, eventRowTime, eventTile } from "@stoop/core/eventList";
import { myEventResponse, scheduledEventOf } from "@stoop/core/scheduledEvents";
import type { Channel } from "@stoop/gen/stoop/chat/v1/channel_pb";
import { EventResponse, type Message } from "@stoop/gen/stoop/chat/v1/message_pb";
import { memo, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { CheckIcon, LinkIcon, LockIcon, MapPinIcon, SpeakerIcon } from "../../components/Icons";
import { type Theme, tokens, useTheme } from "../../theme";
import { type ShownPlace, shownPlace } from "../Channel/eventPlace";
import { goingCount } from "./eventListRules";

const TILE = 44;

// One event on the Events screen, a card as an Activity row's: a date
// tile (the start's weekday and day, green while it is happening), the
// title, when it is in the device's zone and where (a voice room by its
// name, "A private room" for one the reader can't see or while the
// space's voice is off, an in-person place, a link without its scheme),
// then its channel (a lock for a private one) and how many are going.
// The reader's own Going is a tick at the end. A press opens the channel
// at the card, where every other action is; on the reader's own row,
// while the event is still open, a long press opens a menu with Edit
// event (EventRowMenu). While it is happening in a room
// the reader can join, a Join button after the tick pushes the room, as
// the card's own Join does.
export default memo(function EventListRow({
  card,
  channel,
  rooms,
  voiceOn,
  now,
  myUserId,
  onPress,
  onJoin,
  onMenu,
  onEdit,
}: {
  card: Message;
  // The card's channel among the reader's, undefined if not listed.
  channel?: Channel;
  rooms: VoiceRooms;
  voiceOn: boolean;
  now: Date;
  myUserId: string;
  onPress: (card: Message) => void;
  onJoin: (room: Channel) => void;
  // On a row the reader may edit (their own, still open): a long press
  // opens its menu, and a screen reader's Edit event opens the form.
  onMenu?: (card: Message) => void;
  onEdit?: (card: Message) => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const event = scheduledEventOf(card);
  if (!event) return null;
  const live = eventGroupOf(event, now) === "now";
  const tile = eventTile(event);
  const time = eventRowTime(event, now);
  const place = shownPlace(event, rooms, voiceOn);
  const where = placeWords(place);
  const going = myEventResponse(event, myUserId) === EventResponse.GOING;
  const count = goingCount(event);
  const channelWords = channel ? (channel.private ? `${channel.name}, private` : `#${channel.name}`) : "";
  const label = [
    live ? "Happening now" : tile && `${tile.weekday} ${tile.day}`,
    event.title,
    time,
    where,
    channelWords,
    count,
    going && "You are going",
  ]
    .filter(Boolean)
    .join(", ");
  const room = live && place.kind === "room" ? place.room : null;
  const actions = [
    ...(room ? [{ name: "join", label: `Join ${room.name}` }] : []),
    ...(onEdit ? [{ name: "edit", label: "Edit event" }] : []),
  ];

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint="Opens it in its channel"
      // The row is one element to a screen reader, so Join and Edit event
      // are actions on it too.
      accessibilityActions={actions.length > 0 ? actions : undefined}
      onAccessibilityAction={(action) => {
        if (room && action.nativeEvent.actionName === "join") onJoin(room);
        if (onEdit && action.nativeEvent.actionName === "edit") onEdit(card);
      }}
      onPress={() => onPress(card)}
      onLongPress={onMenu ? () => onMenu(card) : undefined}
      testID="event-list-row"
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
    >
      <View style={[styles.tile, live && styles.tileLive]}>
        {tile && (
          <>
            <Text style={styles.weekday} maxFontSizeMultiplier={1.3}>
              {tile.weekday}
            </Text>
            <Text style={styles.day} maxFontSizeMultiplier={1.3}>
              {tile.day}
            </Text>
          </>
        )}
      </View>
      <View style={styles.main}>
        <Text style={styles.title} numberOfLines={2}>
          {event.title}
        </Text>
        <View style={styles.when}>
          <Text style={[styles.muted, styles.time]} numberOfLines={2}>
            {time}
          </Text>
          {where && (
            <View style={styles.place}>
              {placeIcon(place, theme.textMuted)}
              <Text style={[styles.muted, styles.shrink]} numberOfLines={1}>
                {where}
              </Text>
            </View>
          )}
        </View>
        {(!!channel || !!count) && (
          <View style={styles.line}>
            {channel?.private && <LockIcon color={theme.textMuted} size={12} />}
            <Text style={[styles.muted, styles.shrink]} numberOfLines={1}>
              {channel ? (channel.private ? channel.name : `#${channel.name}`) : ""}
              {channel && count ? " · " : ""}
              {count}
            </Text>
          </View>
        )}
      </View>
      {going && (
        <View style={styles.tick}>
          <CheckIcon color={theme.onAccent} size={14} />
        </View>
      )}
      {room && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Join ${room.name}`}
          onPress={() => onJoin(room)}
          testID="event-list-join"
          style={({ pressed }) => [styles.join, pressed && styles.joinPressed]}
        >
          <Text style={styles.joinText}>Join</Text>
        </Pressable>
      )}
    </Pressable>
  );
});

// What the row says of where the event is; nothing once its room was
// deleted.
function placeWords(place: ShownPlace): string {
  switch (place.kind) {
    case "room":
      return place.room.name;
    case "private":
      return "A private room";
    case "address":
      return place.text;
    case "link":
      return place.label;
    case "none":
      return "";
  }
}

function placeIcon(place: ShownPlace, color: string): ReactNode {
  if (place.kind === "address") return <MapPinIcon color={color} size={14} />;
  if (place.kind === "link") return <LinkIcon color={color} size={14} />;
  return <SpeakerIcon color={color} size={14} />;
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    card: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      marginHorizontal: 12,
      paddingVertical: 10,
      paddingHorizontal: 12,
      borderRadius: tokens.radiusMd,
      borderWidth: 1,
      borderColor: theme.border,
      backgroundColor: theme.panel,
    },
    pressed: {
      backgroundColor: theme.raised,
    },
    tile: {
      width: TILE,
      height: TILE,
      borderRadius: tokens.radiusMd,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.raised,
    },
    tileLive: {
      backgroundColor: theme.okSoft,
    },
    weekday: {
      color: theme.textMuted,
      fontSize: tokens.textXs,
      fontWeight: "600",
      letterSpacing: 0.66,
      textTransform: "uppercase",
      lineHeight: tokens.textXs * tokens.leadingTight,
    },
    day: {
      color: theme.text,
      fontSize: tokens.textLg,
      fontWeight: "700",
      lineHeight: tokens.textLg * tokens.leadingTight,
    },
    main: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    title: {
      color: theme.text,
      fontSize: tokens.textBody,
      fontWeight: "600",
      lineHeight: tokens.textBody * tokens.leadingUi,
    },
    line: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
    },
    muted: {
      color: theme.textMuted,
      fontSize: tokens.textUi,
      lineHeight: tokens.textUi * tokens.leadingUi,
    },
    // When and where: the place beside the time while both fit whole,
    // otherwise on a line of its own under it (a live row's "Started …
    // · ends …" beside a tick and Join leaves little room), cut only
    // when it is wider than the row.
    when: {
      flexDirection: "row",
      flexWrap: "wrap",
      alignItems: "center",
      columnGap: 8,
    },
    place: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      flexShrink: 1,
      maxWidth: "100%",
    },
    // The time is kept whole, on two lines if the row is that narrow.
    time: {
      flexShrink: 0,
      maxWidth: "100%",
    },
    shrink: {
      flexShrink: 1,
    },
    join: {
      minHeight: 44,
      paddingHorizontal: 16,
      borderRadius: tokens.radiusPill,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.accent,
    },
    joinPressed: {
      opacity: 0.85,
    },
    joinText: {
      color: theme.onAccent,
      fontSize: tokens.textUi,
      fontWeight: "600",
    },
    tick: {
      width: 24,
      height: 24,
      borderRadius: tokens.radiusPill,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.accent,
    },
  });
}
