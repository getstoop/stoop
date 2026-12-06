import { Code, ConnectError } from "@connectrpc/connect";
import { reportOutsideChannel } from "@stoop/core/reports";
import type { Channel } from "@stoop/gen/stoop/chat/v1/channel_pb";
import type { MessageReport } from "@stoop/gen/stoop/chat/v1/report_pb";
import type { ServerEvent } from "@stoop/gen/stoop/realtime/v1/realtime_pb";
import type { OpenReports } from "../../api/reports";

// The Reports screen's rules (./index.tsx, ./useReports.ts), pure so
// they can be tested.

export type ReportsLoad =
  | { state: "loading" }
  | { state: "ready"; token: string; data: OpenReports }
  // Only the server saying the session is over counts as signed out.
  | { state: "ended" }
  // The reader no longer moderates the space, or is no longer in it.
  | { state: "gone" }
  // Never loaded; a later load that fails keeps what was shown.
  | { state: "failed" };

// What a failed load is: the session over, the space's reports not the
// reader's to see (the server answers NotFound or PermissionDenied), or
// the server out of reach.
export function reportsFailure(err: unknown): "ended" | "gone" | "failed" {
  if (!(err instanceof ConnectError)) return "failed";
  if (err.code === Code.Unauthenticated) return "ended";
  if (err.code === Code.NotFound || err.code === Code.PermissionDenied) return "gone";
  return "failed";
}

// The title pill's second line: the space and how many cases are open,
// or the space alone with none.
export function reportsSubtitle(spaceName: string, open: number): string {
  return open > 0 ? `${spaceName} · ${open} open` : spaceName;
}

// Whether the case's channel is private: one in the reader's list that
// is, or one the server gave no way into (a private channel the reader
// is not in), as web's queue has it.
export function reportChannelPrivate(report: MessageReport, channels: Channel[]): boolean {
  return reportOutsideChannel(report) || !!channels.find((channel) => channel.id === report.channelId)?.private;
}

// A channel as the remove confirmation names it, as web's
// channelNameText: a private one without the #.
export const channelText = (name: string, isPrivate: boolean): string => (isPrivate ? name : `#${name}`);

// Whether an event may have changed what the screen shows, so the list
// is asked for again: a case opened, gained a report or closed
// (ReportsChanged, which a channel deleted with open cases sends too);
// the reader's part in the space, or the space, changed (a role, a
// member removed, the space renamed or deleted); a channel of it
// renamed or made private, or the reader added to or taken out of a
// private one (ChannelCreated, ChannelDeleted), which changes whether a
// case has a way into it; a held case's message edited, which changes
// how it reads now and sends no ReportsChanged, and while a request is
// out (`pending`) any message of the space edited, since the answer on
// its way may predate it; and Ready after a reconnect, when anything
// may have been missed.
export function reportsStaleAfter(
  payload: ServerEvent["payload"],
  spaceId: string,
  reports: readonly MessageReport[],
  pending = false,
): boolean {
  switch (payload.case) {
    case "ready":
      return true;
    case "reportsChanged":
    case "memberRoleChanged":
    case "memberRemoved":
    case "channelUpdated":
    case "channelCreated":
    case "channelDeleted":
    case "spaceDeleted":
      return payload.value.spaceId === spaceId;
    case "spaceUpdated":
      return payload.value.space?.id === spaceId;
    case "messageUpdated": {
      const messageId = payload.value.id;
      if (pending && payload.value.spaceId === spaceId) return true;
      return reports.some((report) => report.messageId === messageId);
    }
    default:
      return false;
  }
}
