import type { Message } from "@stoop/gen/stoop/chat/v1/message_pb";

// What an open thread does about the reply its route names (`focusId`: a
// notification or a link tapped while the thread is in front changes it
// there), as the channel does (focusAsk.ts): goes to it once, landing on
// it if it is among the replies loaded, or else once the page around it
// is. `goneTo` is the last one it went to, or gave up on; the one the
// thread opened with is its opening's, which loads the page that holds it
// (channelEngine openThread), and is gone to this way only when the
// thread opens without it.
export function focusMove(
  focusId: string | undefined,
  goneTo: string | undefined,
  replies: Message[],
): { do: "stay" } | { do: "land" | "load"; id: string } {
  if (!focusId || focusId === goneTo) return { do: "stay" };
  return { do: replies.some((reply) => reply.id === focusId) ? "land" : "load", id: focusId };
}
