import { eventCardPreview } from "../core/scheduledEvents";
import type { Message } from "../gen/stoop/chat/v1/message_pb";
import { EventIcon } from "./Icons";
import { marked } from "./MessageBody";

// An event's card where a message is shown in brief (a pin, a search
// result, a linked message's card): its calendar glyph and one-line
// preview, "Event:" and the title as typed, never as Markdown. Nothing
// for another row. highlight marks a search's terms.
export function EventPreview({
  message,
  highlight,
}: {
  message: Message;
  highlight?: RegExp | null;
}) {
  const preview = eventCardPreview(message);
  if (preview === null) return null;
  return (
    <span className="event-preview">
      <EventIcon />
      <span>{marked(preview, highlight)}</span>
    </span>
  );
}
