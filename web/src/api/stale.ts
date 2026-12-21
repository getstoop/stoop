import type { Query, QueryClient } from "@tanstack/react-query";

// Refetches one query. A first load still in flight is left to finish and
// then fetched again: TanStack dedupes a refetch onto a load that has no
// data yet rather than restarting it, and that load may have read the
// server before whatever prompted this.
export function refetch(queryClient: QueryClient, query: Query) {
  const again = () =>
    queryClient.invalidateQueries({ queryKey: query.queryKey, exact: true });
  if (
    query.state.fetchStatus === "fetching" &&
    query.state.data === undefined
  ) {
    return query
      .fetch()
      .catch(() => {})
      .then(again);
  }
  return again();
}

// Refetches every query under a key, first loads included (refetch).
export function refetchMatching(
  queryClient: QueryClient,
  queryKey: readonly unknown[],
) {
  return Promise.all(
    queryClient
      .getQueryCache()
      .findAll({ queryKey })
      .map((q) => refetch(queryClient, q)),
  );
}

// Refetches every query whose data landed before `at`, in-flight ones
// included. Called when the gateway's Ready arrives: it is sent after the
// socket is subscribed, so anything fetched earlier may predate an event
// this socket never heard.
export function refetchOlderThan(queryClient: QueryClient, at: number) {
  return Promise.all(
    queryClient
      .getQueryCache()
      .findAll({ predicate: (q) => q.state.dataUpdatedAt < at })
      .map((q) => refetch(queryClient, q)),
  );
}

// A refetch of every query under a key that waits for the events asking
// for it to pause: each call puts it off by `pause` ms, but never longer
// than `max` ms after the first call still waiting, so a burst is one
// request and a steady stream still refreshes. `now` asks at once, for
// an event whose answer the reader is waiting on, and takes any wait
// still pending with it. Either way a fetch still out is restarted, so
// the answer is from after the latest event.
export function pausedRefetch(
  queryKey: readonly unknown[],
  pause: number,
  max: number,
): ((queryClient: QueryClient) => void) & {
  now: (queryClient: QueryClient) => void;
} {
  let timer: ReturnType<typeof setTimeout> | undefined;
  // When the first call still waiting asked.
  let firstAsked: number | undefined;
  const now = (queryClient: QueryClient) => {
    clearTimeout(timer);
    timer = undefined;
    firstAsked = undefined;
    // A first load still out may have read the server before the event:
    // it is fetched again once it lands (refetch).
    void refetchMatching(queryClient, queryKey);
  };
  const later = (queryClient: QueryClient) => {
    clearTimeout(timer);
    const at = Date.now();
    firstAsked ??= at;
    const wait = Math.min(pause, firstAsked + max - at);
    timer = setTimeout(() => now(queryClient), wait);
  };
  return Object.assign(later, { now });
}
