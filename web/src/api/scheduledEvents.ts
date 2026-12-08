import { type QueryClient, useQuery } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import type { EventUpdate } from "../core/eventEdit";
import type { EventRequest } from "../core/eventForm";
import {
  myEventResponse,
  nextEventResponse,
  scheduledEventOf,
} from "../core/scheduledEvents";
import { EventResponse, type Message } from "../gen/stoop/chat/v1/message_pb";
import { announce } from "../stores/announcer";
import { notice } from "../stores/dialogs";
import { holdRow, isLive, jumpToLatest } from "./channelLog";
import { chatClient } from "./clients";
import { errorText } from "./errors";
import { refetchMatching } from "./stale";

// An event's writes (docs/architecture/messaging.md → Events), the way a
// poll's are (api/polls.ts): nothing is applied before the server
// answers, and the answer, the card as it now stands, is held as the
// reader's own send is. An answer that changed nothing is answered with
// the card as it was and no event follows.

// The answer on its way for each card, by message id: the button
// pressed. Kept here rather than in the card, which the list unmounts
// when it scrolls away.
const pending = new Map<string, EventResponse>();
const listeners = new Set<() => void>();

function setPending(messageId: string, pressed: EventResponse | null) {
  if (pressed === null) pending.delete(messageId);
  else pending.set(messageId, pressed);
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

// An answer the server has not settled by then is given up, as a vote is.
const ANSWER_TIMEOUT_MS = 15_000;

// The button whose answer is on its way, or null.
export function usePendingAnswer(messageId: string): EventResponse | null {
  return useSyncExternalStore(subscribe, () => pending.get(messageId) ?? null);
}

// The reader pressed Going or Can't go: sends that answer, or clears it
// when it is already theirs, unless an answer is already out. A refusal
// is said in a notice and leaves the card as the server has it.
export async function pressEventAnswer(
  message: Message,
  pressed: EventResponse,
  myUserId: string | undefined,
): Promise<void> {
  const event = scheduledEventOf(message);
  if (!event || pending.has(message.id)) return;
  const response = nextEventResponse(myEventResponse(event, myUserId), pressed);
  setPending(message.id, pressed);
  try {
    const answer = await chatClient.setEventResponse(
      { messageId: message.id, response },
      { timeoutMs: ANSWER_TIMEOUT_MS },
    );
    if (answer.message) holdRow(message.channelId, answer.message);
    announce(ANNOUNCED[response]);
  } catch (err) {
    notice({ title: "Couldn't answer", body: errorText(err) });
  } finally {
    setPending(message.id, null);
  }
}

const ANNOUNCED: Record<EventResponse, string> = {
  [EventResponse.GOING]: "You're going",
  [EventResponse.NOT_GOING]: "You can't go",
  [EventResponse.UNSPECIFIED]: "Answer taken back",
};

// Posts a new event (core/eventForm eventRequest). Resolves once the
// server has answered, and only a refusal of the event itself rejects.
// The answer is held as the reader's own send is; posted from inside
// history, the view moves to the newest page.
export async function createEvent(request: EventRequest): Promise<void> {
  const { message } = await chatClient.createEvent(request);
  if (!message) return;
  const view = { channelId: request.channelId };
  if (isLive(view)) {
    holdRow(request.channelId, message);
    return;
  }
  jumpToLatest(view).catch((err) =>
    notice({ title: "Couldn't show the new event", body: errorText(err) }),
  );
}

// Saves an edit to an event (core/eventEdit eventUpdate). Resolves once
// the server has answered, and only a refusal of the edit rejects. The
// card that comes back is held as the reader's own send is; a change
// line, when the time or place changed, arrives as any new row does.
export async function updateEvent(
  channelId: string,
  update: EventUpdate,
): Promise<void> {
  const { message } = await chatClient.updateEvent(update);
  if (message) holdRow(channelId, message);
  announce("Event saved");
}

// Cancels an event. A refusal is said in a notice.
export async function cancelEvent(message: Message): Promise<void> {
  try {
    const answer = await chatClient.cancelEvent({ messageId: message.id });
    if (answer.message) holdRow(message.channelId, answer.message);
    announce("Event cancelled");
  } catch (err) {
    notice({ title: "Couldn't cancel the event", body: errorText(err) });
  }
}

// A space's Events page (routes/Events) and the sidebar's Events button:
// the cards of its events that are live or still to come, in channels the
// reader can read, earliest first. One query for both, dropped by the
// realtime client (api/ws.ts) whenever a card arrives, changes or goes,
// and whenever a channel enters or leaves the reader's list, so it is
// fetched again rather than patched.
export const eventsKey = (spaceId: string) => ["events", spaceId];

export function useEvents(spaceId: string) {
  return useQuery({
    queryKey: eventsKey(spaceId),
    queryFn: async () => (await chatClient.listEvents({ spaceId })).messages,
    enabled: spaceId !== "",
  });
}

export function invalidateEvents(queryClient: QueryClient, spaceId: string) {
  if (!spaceId) return;
  // A first load still in flight may have read the server before this
  // change: refetchMatching fetches again once it lands.
  void refetchMatching(queryClient, eventsKey(spaceId));
}
