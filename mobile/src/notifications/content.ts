import { activityEntryKey, activityVerb } from "@stoop/core/activity";
import { type ActivityItem, ActivityKind } from "@stoop/gen/stoop/chat/v1/activity_pb";
import type { PlaceNames } from "./places";

// What a notification says for an activity item, and what it carries
// for whoever opens it.

// The one payload a notification carries, whichever way it arrived:
// where to go when it is tapped. Plain JSON values; an empty string
// where the item has none (a direct message's space, no thread).
export type NotificationData = {
  serverId: string;
  itemId: string;
  kind: ActivityKind;
  spaceId: string;
  channelId: string;
  threadRootId: string;
  messageId: string;
  // Whether the channel or conversation shows the message: with a
  // threadRootId, a reply also sent there.
  inChannel: boolean;
};

const text = (value: unknown): value is string => typeof value === "string";

// The payload read back from the system, which hands over whatever was
// stored: nothing for data that isn't whole, every field present and
// the IDs a tap can't do without not empty. A report names no channel
// and no message, and a tap opens its space's Reports, so it needs the
// space instead.
export function notificationData(data: unknown): NotificationData | null {
  if (typeof data !== "object" || data === null) return null;
  const { serverId, itemId, kind, spaceId, channelId, threadRootId, messageId, inChannel } = data as Record<string, unknown>;
  if (!text(serverId) || !text(itemId) || !text(channelId) || !text(messageId)) return null;
  if (!text(spaceId) || !text(threadRootId) || typeof kind !== "number") return null;
  if (typeof inChannel !== "boolean") return null;
  if (!serverId || !itemId) return null;
  // A report about a person names nothing: a tap opens the server's
  // Reports.
  const read = { serverId, itemId, kind, spaceId, channelId, threadRootId, messageId, inChannel };
  if (kind === ActivityKind.USER_REPORT) return read;
  if (kind === ActivityKind.REPORT ? !spaceId : !channelId || !messageId) return null;
  return read;
}

export type NotificationContent = {
  identifier: string;
  title: string;
  subtitle: string | undefined;
  body: string;
  data: NotificationData;
};

// The identifier is the entry's key under its server (core
// activityEntryKey): one notification per conversation or thread, each
// new message replacing the last, and a mention or a reply its own. A
// direct message is titled by its sender alone. The subtitle says
// where, nearest first, leaving out what the person can't mistake: the
// server's name only when more than one is saved. With the text hidden
// (src/alertPrefs) it names neither who nor what: "Someone mentioned
// you", a direct message just "New direct message", no body; where it
// happened is still said, and the data is what it always is. A report
// says who reported a message and, as its body, the space (`names.space`,
// which places.ts gives a report always), never the message's words,
// whatever the switch; the server only when more than one is saved. A
// report about a person says who reported a person and, as its body,
// the server; never the person reported, whatever the switch, so their
// name stays out of the system's notification store.
export function notificationContent(
  item: ActivityItem,
  server: { id: string; name: string },
  names: PlaceNames,
  { manyServers, showText = true }: { manyServers: boolean; showText?: boolean },
): NotificationContent {
  const who = showText ? item.actor?.displayName || item.actor?.username || "Someone" : "Someone";
  let title = `${who} ${activityVerb(item.kind)}`;
  if (item.kind === ActivityKind.DM) title = showText ? who : "New direct message";
  const data = {
    serverId: server.id,
    itemId: item.id,
    kind: item.kind,
    spaceId: item.spaceId,
    channelId: item.channelId,
    threadRootId: item.threadRootId,
    messageId: item.messageId,
    inChannel: item.inChannel,
  };
  const identifier = `${server.id}:${activityEntryKey(item)}`;
  if (item.kind === ActivityKind.USER_REPORT) {
    return { identifier, title, subtitle: undefined, body: server.name, data };
  }
  if (item.kind === ActivityKind.REPORT) {
    return {
      identifier,
      title,
      subtitle: manyServers && server.name ? server.name : undefined,
      body: names.space ?? "",
      data,
    };
  }
  const where = [
    names.channel ? `#${names.channel}` : undefined,
    names.space,
    manyServers ? server.name : undefined,
  ].filter(Boolean);
  return {
    identifier,
    title,
    subtitle: where.length > 0 ? where.join(" · ") : undefined,
    body: showText ? item.preview : "",
    data,
  };
}
