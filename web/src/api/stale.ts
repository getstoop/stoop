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

// Asks for a list again if a fetch of it is out now. Called by whatever
// writes to a held list from an event or an action's answer: the fetch
// out may have read the server before the change, and its answer would
// land over the write with nothing to ask again (a page that mounts a
// list fetches it, so this is not rare). Asked again, the answer is from
// after the change. Nothing is fetched when nothing is out.
export function refetchIfInFlight(
  queryClient: QueryClient,
  queryKey: readonly unknown[],
) {
  const query = queryClient.getQueryCache().find({ queryKey, exact: true });
  if (query?.state.fetchStatus === "fetching") {
    return refetch(queryClient, query);
  }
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
