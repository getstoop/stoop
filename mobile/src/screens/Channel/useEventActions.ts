import { Code, ConnectError } from "@connectrpc/connect";
import type { VoiceRooms } from "@stoop/core/channelHeader";
import { scheduledEventOf } from "@stoop/core/scheduledEvents";
import type { Channel } from "@stoop/gen/stoop/chat/v1/channel_pb";
import type { EventResponse, Message } from "@stoop/gen/stoop/chat/v1/message_pb";
import { useCallback } from "react";
import { Linking, Platform } from "react-native";
import { errorText } from "../../api/errors";
import { channelLink } from "../../api/shareLinks";
import { useOpenPlace } from "../../hooks/useOpenPlace";
import type { SavedServer } from "../../servers";
import { addToCalendar } from "./addToCalendar";
import type { ChannelEngine } from "./channelEngine";
import { calendarEntry, mapsSearchUrl, shownPlace } from "./eventPlace";
import { pressEventAnswer } from "./pendingAnswers";
import { roomRoute } from "./routes";

// What the channel screen does with an event's card (docs/architecture/
// messaging.md → Events): Going and Can't go (pendingAnswers), Join,
// which opens the voice room as its row on the Spaces tab does, or goes
// back to it when this channel was opened over it, a link
// or an in-person place opened outside the app, Add to calendar, and
// Cancel event and Delete event from the card's menu. What fails is said in a line over
// the composer (`notify`), the card left as the server has it.
export function useEventActions({
  server,
  spaceId,
  myUserId,
  rooms,
  voiceOn,
  engine,
  notify,
}: {
  server: SavedServer;
  spaceId: string;
  myUserId: string | undefined;
  rooms: VoiceRooms;
  voiceOn: boolean;
  engine: Pick<ChannelEngine, "respond" | "remove" | "cancelEvent">;
  notify: (title: string, body?: string) => void;
}) {
  const openPlace = useOpenPlace();
  const { respond, remove, cancelEvent: cancel } = engine;

  const answer = useCallback(
    (message: Message, pressed: EventResponse) => {
      if (!myUserId) return;
      pressEventAnswer(respond, message, pressed, myUserId).catch((err) =>
        notify("Couldn't answer", answerRefusal(err)),
      );
    },
    [respond, myUserId, notify],
  );
  const join = useCallback(
    (room: Channel) => openPlace(roomRoute(server.id, spaceId, room.id)),
    [openPlace, server.id, spaceId],
  );
  const openLink = useCallback(
    (url: string) => {
      Linking.openURL(url).catch(() => notify("Couldn't open the link"));
    },
    [notify],
  );
  const openAddress = useCallback(
    (text: string) => {
      Linking.openURL(mapsSearchUrl(text, Platform.OS === "ios" ? "ios" : "android")).catch(() =>
        notify("Couldn't open maps"),
      );
    },
    [notify],
  );
  const calendar = useCallback(
    (message: Message) => {
      const event = scheduledEventOf(message);
      const roomLink = (room: Channel) => channelLink(server.origin, spaceId, room.id);
      const entry = event && calendarEntry(event, shownPlace(event, rooms, voiceOn), roomLink);
      if (!entry) return;
      addToCalendar(entry).catch(() => notify("Couldn't open the calendar"));
    },
    [rooms, voiceOn, notify, server.origin, spaceId],
  );
  // The card goes with its answers and the lines about it.
  const deleteEvent = useCallback(
    (message: Message) => {
      remove(message).catch((err) => notify("Couldn't delete the event", errorText(err)));
    },
    [remove, notify],
  );

  // The card stays, marked cancelled, and the people going are told.
  const cancelEvent = useCallback(
    (message: Message) => {
      cancel(message).catch((err) => notify("Couldn't cancel the event", answerRefusal(err)));
    },
    [cancel, notify],
  );

  return { answer, join, openLink, openAddress, calendar, cancelEvent, deleteEvent };
}

// A server added before it carried events is not checked again, and
// answers that it has no such call.
function answerRefusal(err: unknown): string {
  if (err instanceof ConnectError && err.code === Code.Unimplemented) return "This server needs an update first.";
  return errorText(err);
}
