import { myEventResponse, nextEventResponse, scheduledEventOf } from "@stoop/core/scheduledEvents";
import { EventResponse, type Message } from "@stoop/gen/stoop/chat/v1/message_pb";
import { useSyncExternalStore } from "react";
import { AccessibilityInfo } from "react-native";

// A press on an event card's Going or Can't go (docs/architecture/
// messaging.md → Events), the way a poll's vote goes (pendingVotes): the
// answer it makes (core/scheduledEvents nextEventResponse) goes to the
// server, and the card changes only when the answer, or the event,
// lands; meanwhile the pressed button shows it is on its way and the card
// takes no other answer. Kept here, by card, rather than in the card,
// which the list unmounts when it scrolls away.

const pending = new Map<string, EventResponse>();
const listeners = new Set<() => void>();

function setPending(messageId: string, pressed: EventResponse | null) {
  if (pressed === null) pending.delete(messageId);
  else pending.set(messageId, pressed);
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

// The button whose answer is on its way on this card, or null.
export const pendingAnswer = (messageId: string): EventResponse | null => pending.get(messageId) ?? null;

export function usePendingAnswer(messageId: string): EventResponse | null {
  return useSyncExternalStore(subscribe, () => pendingAnswer(messageId));
}

const SAID: Record<EventResponse, string> = {
  [EventResponse.GOING]: "Going",
  [EventResponse.NOT_GOING]: "Can't go",
  [EventResponse.UNSPECIFIED]: "Answer taken back",
};

// Sends the answer a press on `pressed` makes, through `respond` (the
// channel engine's, which merges the answer), unless an answer on this
// card is out already. A screen reader hears what it did; a refusal is
// thrown for the caller to say, the card left as the server has it.
export async function pressEventAnswer(
  respond: (message: Message, response: EventResponse) => Promise<void>,
  message: Message,
  pressed: EventResponse,
  myUserId: string,
): Promise<void> {
  const event = scheduledEventOf(message);
  if (!event || pending.has(message.id)) return;
  const next = nextEventResponse(myEventResponse(event, myUserId), pressed);
  setPending(message.id, pressed);
  try {
    await respond(message, next);
    AccessibilityInfo.announceForAccessibility(SAID[next]);
  } finally {
    setPending(message.id, null);
  }
}
