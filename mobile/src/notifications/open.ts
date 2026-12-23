import { ActivityKind } from "@stoop/gen/stoop/chat/v1/activity_pb";
import { channelRoute, reportsRoute, roomRoute, threadRoute, userReportsRoute } from "../screens/Channel/routes";
import type { Tap } from "./pendingTap";

// What a tapped notification opens, and how: the route its data names,
// as an Activity row's (its thread at the reply when it has a thread,
// else its channel, or a direct message's conversation, which has no
// space, at the message; a report its space's Reports; a report about a
// person the server's Reports), and what the
// server layout that finds the tap waiting does about it
// (OpenTappedNotification.tsx performs it). A tap doesn't say that its
// channel is a voice room: one whose screen is open already is gone to
// there ("room"), and otherwise the channel's route hands it to the
// room's screen (screens/Channel/ChannelOrRoom).

export type NotificationRoute =
  | ReturnType<typeof channelRoute>
  | ReturnType<typeof threadRoute>
  | ReturnType<typeof reportsRoute>
  | ReturnType<typeof userReportsRoute>;

const isReport = (tap: Tap) => tap.kind === ActivityKind.REPORT;
// A report about a person, to a server admin: it names nothing but the
// server.
const isUserReport = (tap: Tap) => tap.kind === ActivityKind.USER_REPORT;

export function notificationRoute(data: Tap): NotificationRoute {
  const { serverId, spaceId, channelId, threadRootId, messageId } = data;
  if (isUserReport(data)) return userReportsRoute(serverId);
  if (isReport(data)) return reportsRoute(serverId, spaceId);
  return threadRootId
    ? threadRoute(serverId, spaceId, channelId, threadRootId, messageId)
    : channelRoute(serverId, spaceId, channelId, messageId);
}

// Where the route's screen is, going by the screen in front (its
// segments and params, as expo-router's useSegments and
// useGlobalSearchParams say them): "here" when it is that screen, so
// nothing is pushed; "under" when the route is a channel and the screen
// in front is one of its threads, its pinned messages or its members, so going back
// reaches it; "elsewhere" for a push.
export function placeOf(
  route: NotificationRoute,
  segments: string[],
  params: Record<string, unknown>,
): "here" | "under" | "elsewhere" {
  const same = Object.entries(route.params).every(([key, value]) => key === "focus" || params[key] === value);
  if (!same) return "elsewhere";
  const path = `/${segments.join("/")}`;
  if (path === route.pathname) return "here";
  return OVER_CHANNEL.some((over) => path === `${route.pathname}/${over}`) ? "under" : "elsewhere";
}

// The screens pushed over a channel that going back from reaches it,
// by what their routes add to its path.
const OVER_CHANNEL = ["thread/[rootId]", "pins", "members", "people"];

// The layout that found the tap: its server, the servers saved, whether
// it is only now mounting (the tap launched the app, or swapped to this
// server), and the screen in front.
export type TapScene = {
  serverId: string;
  saved: string[];
  mounting: boolean;
  segments: string[];
  params: Record<string, unknown>;
  // Whether the tap's channel is a voice room whose screen is on the
  // server's stack, in front or under others.
  roomOpen: boolean;
};

export type TapAction =
  // A server forgotten since: the tap is let go.
  | { do: "drop" }
  // Another saved server's: swap to it, whose layout then finds the tap.
  | { do: "swap"; serverId: string }
  // This server's, and a space with no channel named (a shared link to
  // the space): the Spaces tab, with that space picked on its rail. A
  // layout only now mounting is on that tab already (`shown`);
  // otherwise everything over the tabs is closed to reach it.
  | { do: "space"; spaceId: string; shown: boolean }
  // This server's. What is in the way is closed first, so the screen
  // doesn't open inside a sheet: whatever the root stack holds over the
  // server (the switcher's sheet, a sign-in), or a sheet over the tabs
  // (New message, Add a space). Then the
  // screen in front goes to the message ("focus"), the app goes back to
  // the channel under its thread ("back"), or the route is pushed.
  | { do: "open"; route: NotificationRoute; close?: "over" | "sheet"; how: "focus" | "back" | "push" }
  // This server's, in a voice room whose screen is open already: that
  // screen shows the message on its Chat side (or its Call with none),
  // whatever is over it closed, a sheet included.
  | { do: "room"; route: ReturnType<typeof roomRoute>; close?: "over" };

// The server's own sheets over its tabs, by their route segment.
const SHEETS = new Set(["new-message", "add-space"]);

// As the layout mounts its stack holds nothing yet, and the screen in
// front may still be said as the one before a swap, so the route is
// pushed without a look at it. What lies under a closed sheet isn't
// looked at either: there the screen is pushed even if it is the one
// beneath.
export function tapAction(tap: Tap, scene: TapScene): TapAction {
  if (tap.serverId !== scene.serverId) {
    return scene.saved.includes(tap.serverId) ? { do: "swap", serverId: tap.serverId } : { do: "drop" };
  }
  if (!tap.channelId && !isReport(tap) && !isUserReport(tap)) {
    return { do: "space", spaceId: tap.spaceId, shown: scene.mounting };
  }
  const onServer = scene.segments[0] === "s";
  if (scene.roomOpen && !scene.mounting && tap.channelId && !tap.threadRootId) {
    const route = roomRoute(tap.serverId, tap.spaceId, tap.channelId, { focus: tap.messageId });
    return { do: "room", route, ...(onServer ? {} : { close: "over" }) };
  }
  const route = notificationRoute(tap);
  if (scene.mounting || !onServer) return { do: "open", route, close: "over", how: "push" };
  if (SHEETS.has(scene.segments[2])) return { do: "open", route, close: "sheet", how: "push" };
  const place = placeOf(route, scene.segments, scene.params);
  return { do: "open", route, how: place === "here" ? "focus" : place === "under" ? "back" : "push" };
}
