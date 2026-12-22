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

// Changes a held list from an event or an action's answer. A fetch of the
// list already out may have read the server before the change, and its
// answer would land over it with nothing to ask again, so it is dropped
// and the list asked for again (refetchIfInFlight). Not for a change made
// `ahead` of the server, which would still answer with the state before
// it: what tells of the change once the server has it asks instead.
export function patchList<Row>(
  queryClient: QueryClient,
  queryKey: readonly unknown[],
  update: (rows: Row[]) => Row[],
  ahead = false,
) {
  queryClient.setQueryData<Row[]>(queryKey, (old) => old && update(old));
  if (!ahead) refetchIfInFlight(queryClient, queryKey);
}

// The queries refetchIfInFlight is asking for again, and whether a change
// since then owes one more.
const reasks = new WeakMap<Query, { owed: boolean }>();

// Asks for a list again if a fetch of it is out, so the answer that stays
// was requested after the change just made. The fetch out never lands,
// except a first load, which has nothing to fall back on: it lands and
// the list is then asked for again. Nothing out, nothing fetched.
//
// A burst of changes costs one request at a time: a change while a re-ask
// is out owes one more, sent when that one lands. Its answer may be from
// before the later change, and shows until the owed one lands.
function refetchIfInFlight(
  queryClient: QueryClient,
  queryKey: readonly unknown[],
) {
  const query = queryClient.getQueryCache().find({ queryKey, exact: true });
  if (query?.state.fetchStatus !== "fetching") return;
  // On no page, so TanStack would not fetch it again, nor drop the one
  // out: its next mount asks. Reverting keeps the change, which is what
  // the query reverts to once written during a fetch.
  if (query.state.data !== undefined && !query.isActive()) {
    void query.cancel({ revert: true });
    query.invalidate();
    return;
  }
  const reask = reasks.get(query);
  if (reask) reask.owed = true;
  else void askAgain(queryClient, query);
}

async function askAgain(queryClient: QueryClient, query: Query) {
  const reask = { owed: false };
  reasks.set(query, reask);
  do {
    reask.owed = false;
    await refetch(queryClient, query);
  } while (reask.owed);
  reasks.delete(query);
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
