import { attachmentKind, attachmentLabel } from "@stoop/core/attachments";
import { previewText } from "@stoop/core/markdown/text";
import { messagePreview } from "@stoop/core/messagePreview";
import { pollPreview } from "@stoop/core/polls";
import { reminderPreview } from "@stoop/core/reminders";
import { eventCardPreview } from "@stoop/core/scheduledEvents";
import type { Attachment, Message } from "@stoop/gen/stoop/chat/v1/message_pb";

// What a linked message's card says of it, in brief.

// The most images a card shows.
const MOST_IMAGES = 4;

export const briefImages = (message: Message): Attachment[] =>
  message.attachments.filter((attachment) => attachmentKind(attachment) === "image").slice(0, MOST_IMAGES);

// The message's words without their markup, a spoiler's covered; a
// poll's, an event's or a reminder's line; or, with neither words nor
// images, its first file's name. Empty when there is nothing to say.
export function briefWords(message: Message): string {
  const line = pollPreview(message) ?? eventCardPreview(message) ?? reminderPreview(message);
  if (line !== null) return line;
  if (message.content) return previewText(message.content);
  return briefImages(message).length > 0 ? "" : messagePreview(message);
}

// The card read aloud: who said it, where and when, then its words, or
// its images' names when it has none.
export function briefLabel(message: Message, name: string, channelName: string, when: string): string {
  const said = briefWords(message) || briefImages(message).map(attachmentLabel).join(", ");
  const head = `${name} in #${channelName}, ${when}`;
  return said ? `${head}: ${said}` : head;
}
