import type { QueryClient } from "@tanstack/react-query";
import {
  type ActivityData,
  deletionMayClearActivity,
  type ReadMarkers,
  type ReadPlace,
  readBeforeArrival,
  readMayClearActivity,
  withActivityItem,
  withActivityRead,
  withReadMarker,
} from "../core/activity";
import type { ActivityItem } from "../gen/stoop/chat/v1/activity_pb";
import { refetchIfInFlight } from "./stale";

// The ["activity"] query cache, kept in sync by the WS client. The
// feed's rules live in core/activity.ts, shared with the phone; this
// file applies them to the cache.

// The read markers this tab has heard move (core ReadMarkers), beside
// the cache they are judged against.
const heardMarkers = new WeakMap<QueryClient, ReadMarkers>();
const NO_MARKERS: ReadMarkers = new Map();

// Adds a freshly delivered item to the cache. The feed is fetched
// instead when it hasn't been loaded yet, and when the item arrives
// unread behind a marker already heard: its event lost a race with the
// read's, and the server's record is the one to show (core
// readBeforeArrival).
export function receiveActivityItem(
  queryClient: QueryClient,
  item: ActivityItem,
) {
  const current = queryClient.getQueryData<ActivityData>(["activity"]);
  const markers = heardMarkers.get(queryClient) ?? NO_MARKERS;
  if (!current || readBeforeArrival(item, markers)) {
    queryClient.invalidateQueries({ queryKey: ["activity"] });
    return;
  }
  const next = withActivityItem(current, item);
  if (next !== current) {
    queryClient.setQueryData<ActivityData>(["activity"], next);
    // A fetch of the feed out now may have read the server before the
    // item was written, and its answer would land over this.
    refetchIfInFlight(queryClient, ["activity"]);
  }
}

// A read marker that moved to messageId, on this device or another, read
// the activity it passed on the server (messaging.md → Reads and
// unreads), so the feed is fetched again when it could have changed. The
// marker is kept for an item still on its way (receiveActivityItem).
export function refetchActivityAfterRead(
  queryClient: QueryClient,
  place: ReadPlace,
  messageId: string,
) {
  heardMarkers.set(
    queryClient,
    withReadMarker(
      heardMarkers.get(queryClient) ?? NO_MARKERS,
      place,
      messageId,
    ),
  );
  const current = queryClient.getQueryData<ActivityData>(["activity"]);
  if (readMayClearActivity(current, place)) {
    queryClient.invalidateQueries({ queryKey: ["activity"] });
  }
}

// A deleted message takes its activity with it on the server, with no
// event of its own, so the feed is fetched again when it could have held
// some.
export function refetchActivityAfterDelete(
  queryClient: QueryClient,
  messageId: string,
) {
  const current = queryClient.getQueryData<ActivityData>(["activity"]);
  if (deletionMayClearActivity(current, messageId)) {
    queryClient.invalidateQueries({ queryKey: ["activity"] });
  }
}

// Marks activity read on the server and mirrors the result into the
// cache: the activity page's "Mark activity read". It reads the feed
// alone; the badges clear when the channel or thread is read.
export async function markActivityRead(
  queryClient: QueryClient,
  ids: string[] | "all",
) {
  const { chatClient } = await import("./clients");
  const res = await chatClient.markActivityRead(
    ids === "all" ? { all: true } : { ids },
  );
  const readAt = nowTimestamp();
  queryClient.setQueryData<ActivityData>(["activity"], (old) =>
    old ? withActivityRead(old, ids, res.unreadCount, readAt) : old,
  );
  return res.unreadCount;
}

function nowTimestamp() {
  const ms = Date.now();
  return {
    $typeName: "google.protobuf.Timestamp" as const,
    seconds: BigInt(Math.floor(ms / 1000)),
    nanos: (ms % 1000) * 1_000_000,
  };
}
