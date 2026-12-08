import { timestampDate } from "@bufbuild/protobuf/wkt";
import {
  answererName,
  type EventState,
  eventTimeLabel,
  goingFaces,
  goingLine,
  myEventResponse,
  takesAnswers,
} from "@stoop/core/scheduledEvents";
import { EventResponse, type ScheduledEvent } from "@stoop/gen/stoop/chat/v1/message_pb";
import { StyleSheet, Text, View } from "react-native";
import Avatar from "../../components/Avatar";
import { ClockIcon } from "../../components/Icons";
import { type Theme, tokens, useTheme } from "../../theme";
import EventButtons from "./EventButtons";
import EventPlaceLine from "./EventPlaceLine";
import type { ShownPlace } from "./eventPlace";
import { messageTime } from "./messageTime";

const FACE = 20;

// The card of an event (EventRow), across the row's whole width: when it
// is, in the reader's zone, where (EventPlaceLine), the details as typed,
// who is going, and while it takes answers the buttons (EventButtons). A
// cancelled one says who cancelled it and when instead. On the menu's
// card (`card`) only the time, the place and who is going are drawn, and
// nothing takes a tap.
export default function EventCard({
  event,
  state,
  place,
  now,
  myUserId,
  origin,
  token,
  card,
  pending,
  onAnswer,
  onJoin,
  onOpenLink,
  onOpenAddress,
  onAddToCalendar,
  onLongPress,
}: {
  event: ScheduledEvent;
  state: EventState;
  place: ShownPlace;
  now: Date;
  myUserId: string;
  origin: string;
  token: string;
  card: boolean;
  pending: EventResponse | null;
  onAnswer?: (pressed: EventResponse) => void;
  onJoin?: () => void;
  onOpenLink?: (url: string) => void;
  onOpenAddress?: (text: string) => void;
  onAddToCalendar?: () => void;
  onLongPress?: () => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  // The shared line ("You and 3 others are going · 1 can't"), the
  // reader's "You" set in full ink.
  const line = goingLine(event, myUserId, answererName);
  const you = myEventResponse(event, myUserId) === EventResponse.GOING && line.startsWith("You");
  const faces = goingFaces(event, myUserId);
  const cancelledAt = event.cancelledAt ? timestampDate(event.cancelledAt) : undefined;
  const link = place.kind === "link" ? place.url : "";

  return (
    <View style={styles.card}>
      <View style={styles.line}>
        <ClockIcon color={theme.textMuted} size={18} />
        <Text style={styles.text}>{eventTimeLabel(event, now)}</Text>
      </View>
      <EventPlaceLine
        place={place}
        onOpenAddress={card ? undefined : onOpenAddress}
        onOpenLink={card ? undefined : onOpenLink}
        onLongPress={onLongPress}
      />
      {!card && event.details !== "" && <Text style={styles.details}>{event.details}</Text>}
      {state !== "cancelled" && (
        <View style={styles.going}>
          {faces.length > 0 && (
            <View style={styles.faces}>
              {faces.map((person) => (
                <Avatar
                  key={person.id}
                  name={answererName(person)}
                  fileId={person.avatarFileId}
                  origin={origin}
                  token={token}
                  size={FACE}
                />
              ))}
            </View>
          )}
          <Text style={styles.goingText}>
            {you && <Text style={styles.you}>You</Text>}
            {you ? line.slice("You".length) : line}
          </Text>
        </View>
      )}
      {state === "cancelled" && (
        <Text style={styles.goingText}>
          {[
            `Cancelled by ${event.cancelledBy ? answererName(event.cancelledBy) : "someone"}`,
            cancelledAt ? messageTime(cancelledAt, true) : "",
          ]
            .filter(Boolean)
            .join(" · ")}
        </Text>
      )}
      {!card && takesAnswers(state) && (
        <EventButtons
          live={state === "live"}
          place={place}
          mine={myEventResponse(event, myUserId)}
          pending={pending}
          onAnswer={onAnswer}
          onJoin={onJoin}
          onOpenLink={onOpenLink && link ? () => onOpenLink(link) : undefined}
          onAddToCalendar={onAddToCalendar}
          onLongPress={onLongPress}
        />
      )}
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    card: {
      marginTop: 8,
      padding: 12,
      gap: 10,
      borderWidth: 1,
      borderColor: theme.border,
      borderRadius: tokens.radiusLg,
      backgroundColor: theme.panel,
    },
    line: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    text: {
      flexShrink: 1,
      color: theme.text,
      fontSize: tokens.textBody,
    },
    details: {
      color: theme.text,
      fontSize: tokens.textBody,
      lineHeight: tokens.textBody * tokens.leadingUi,
    },
    going: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    faces: {
      flexDirection: "row",
      gap: 2,
    },
    goingText: {
      flex: 1,
      minWidth: 0,
      color: theme.textMuted,
      fontSize: tokens.textUi,
    },
    you: {
      color: theme.text,
      fontWeight: "600",
    },
  });
}
