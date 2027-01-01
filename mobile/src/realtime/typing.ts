import type { ClientEventInit } from "./socket";

// At most one signal in this long, as web's composer sends it.
export const TYPING_EVERY_MS = 2500;

export type TypingPlace = {
  // Empty in a direct conversation.
  spaceId: string;
  channelId: string;
  // Set in a thread's composer.
  threadRootId?: string;
};

// Tells the server the person is typing in one composer
// (docs/architecture/realtime.md → Typing), called with the draft before
// and after each change the field reports. Nothing is sent for an empty
// draft, nor for a report that changed no words: the field also reports
// when the custom emoji it draws load, with nobody typing.
export function typingSignal(send: (event: ClientEventInit) => void, place: TypingPlace) {
  let sentAt = 0;
  return (before: string, after: string) => {
    if (after === before || !after.trim()) return;
    const now = Date.now();
    if (now - sentAt < TYPING_EVERY_MS) return;
    sentAt = now;
    const { spaceId, channelId, threadRootId = "" } = place;
    send({ payload: { case: "typing", value: { spaceId, channelId, threadRootId } } });
  };
}
