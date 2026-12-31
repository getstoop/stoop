import type { Channel } from "@stoop/gen/stoop/chat/v1/channel_pb";
import { mentionLabel } from "../../api/spaces";

// What a channel's row on the Spaces tab shows at its end, text channel
// and voice room alike: the muted icon for a channel the reader muted, a
// mention count (`alertCount`, docs/architecture/messaging.md → Alert
// counts), or nothing for unread messages alone, which the bold name
// says. Nothing is waiting in a muted channel or in a muted space; the
// server already counts those as 0, so the check here only keeps the
// row honest.
export type RowMark = "muted" | "mentions" | "unread" | null;

export function rowMark(
  channel: Pick<Channel, "muted" | "unreadCount" | "alertCount">,
  spaceMuted: boolean,
): RowMark {
  if (channel.muted) return "muted";
  if (spaceMuted) return null;
  if (channel.alertCount > 0) return "mentions";
  if (channel.unreadCount > 0) return "unread";
  return null;
}

// Whether the row's name is bold: something is waiting in it.
export const rowBold = (mark: RowMark): boolean => mark === "mentions" || mark === "unread";

// The mark as a screen reader is told it, or null for none.
export function rowMarkLabel(mark: RowMark, channel: Pick<Channel, "alertCount">): string | null {
  if (mark === "mentions") return mentionLabel(channel.alertCount);
  return mark;
}
