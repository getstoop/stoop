import {
  type ActivityItem,
  ActivityKind,
} from "../gen/stoop/chat/v1/activity_pb";
import { shortDateTime } from "./dates";

// What an item's notification stands for: a direct message or a thread's
// reply its place, as its Activity card has it, and anything else itself.
// The place is the thread for a reply in one, in a direct message too,
// except there one also sent to the conversation, which is the
// conversation's like any message in it. A notification collapses by this key (the phone's collapse key, the
// desktop banner's tag), so a conversation or a thread holds one
// notification in the tray.
export function activityEntryKey(item: ActivityItem): string {
  switch (item.kind) {
    case ActivityKind.DM:
    case ActivityKind.THREAD_REPLY:
      return item.threadRootId && !sentToConversation(item)
        ? item.threadRootId
        : item.channelId;
    default:
      return item.id;
  }
}

// Whether an item is about a thread's reply also sent to its direct
// message: a message of the conversation's too, so either place shows it
// and either's read reads it.
export const sentToConversation = (
  item: Pick<ActivityItem, "spaceId" | "threadRootId" | "inChannel">,
): boolean => !item.spaceId && item.threadRootId !== "" && item.inChannel;

export function activityVerb(kind: ActivityKind): string {
  switch (kind) {
    case ActivityKind.REPLY:
      return "replied to you";
    case ActivityKind.DM:
      return "sent you a direct message";
    case ActivityKind.THREAD_REPLY:
      return "replied in a thread";
    case ActivityKind.REPORT:
      return "reported a message";
    case ActivityKind.USER_REPORT:
      return "reported a person";
    default:
      return "mentioned you";
  }
}

// Where an item points, as a path in the web app: a report at its
// space's Reports (it carries no channel and no message), a person report
// at the server admin's Reports (it carries nothing but its reporter),
// anything else at its space channel or its direct message.
export function activityPath(
  item: Pick<ActivityItem, "kind" | "spaceId" | "channelId">,
): string {
  if (item.kind === ActivityKind.REPORT) {
    return `/s/${item.spaceId}/settings?tab=reports`;
  }
  if (item.kind === ActivityKind.USER_REPORT) return "/admin?tab=reports";
  return item.spaceId
    ? `/s/${item.spaceId}/c/${item.channelId}`
    : `/dm/${item.channelId}`;
}

// A row's time. A recent row says how long ago. Past a day, a dated row
// carries the date (nothing above it does: the New section); an undated
// row sits under a day label, so it only needs the time of day.
export function activityTime(
  d: Date,
  dated: boolean,
  now: Date = new Date(),
): string {
  const s = Math.round((now.getTime() - d.getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  if (dated) return shortDateTime(d, now);
  return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}
