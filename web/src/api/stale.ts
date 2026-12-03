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

// Asks for a list again whether or not it is held: a first load still
// out, which may have read the server before whatever prompted this, is
// left to land and then asked again rather than deduped onto.
export function refetchKey(queryClient: QueryClient, queryKey: string[]) {
  const query = queryClient.getQueryCache().find({ queryKey, exact: true });
  if (query) return refetch(queryClient, query);
  return queryClient.invalidateQueries({ queryKey, exact: true });
}

// The re-ask a patched list is owed or has out, by query: `started` once
// its request has gone, `owed` when a patch came after that.
const reasks = new WeakMap<Query, { started: boolean; owed: boolean }>();

// Asks for a list again if a fetch of it is out now. Called by whatever
// writes to a held list from an event or an action's answer: the fetch
// out may have read the server before the change, and its answer would
// land over the write with nothing to ask again (a page that mounts a
// list fetches it, so this is not rare). The fetch out is dropped and
// the list asked again, so the answer that lands was requested after
// the change; a first load, which cannot be dropped, lands and is then
// asked again. Nothing is fetched when nothing is out.
//
// One re-ask at a time, however many patches come: a patch while a
// re-ask waits to start adds nothing, since it will start after the
// patch, and a patch while one is out (its request may have reached the
// server before the change) owes one more, sent once that one lands.
// So a busy list has one request out and at most one owed, never one
// per event. The price: what is promised is the answer that finally
// lands, requested after every patch. In a burst the re-ask already out
// can answer from before a later patch and show the older state for one
// round trip, until the owed one answers.
//
// A list nobody has mounted is not asked again (TanStack refetches only
// what is observed): a fetch of it still out lands as it is, and its
// next mount fetches it.
export function refetchIfInFlight(
  queryClient: QueryClient,
  queryKey: readonly unknown[],
) {
  const query = queryClient.getQueryCache().find({ queryKey, exact: true });
  if (query?.state.fetchStatus !== "fetching") return;
  const reask = reasks.get(query);
  if (reask) {
    if (reask.started) reask.owed = true;
    return;
  }
  void askAgain(queryClient, query);
}

// Whether a list is still being asked for: a fetch of it is out, or a
// re-ask is owed. What is held then may be an in-between answer, not to
// be built on (recomputeSpaceUnread).
export function isBeingAsked(
  queryClient: QueryClient,
  queryKey: readonly unknown[],
): boolean {
  const query = queryClient.getQueryCache().find({ queryKey, exact: true });
  return (
    !!query && (query.state.fetchStatus === "fetching" || reasks.has(query))
  );
}

// When a writer asks again after its patch. "changed", the usual: only
// if the patch changed the row. One that changed nothing is news already
// held, as a read is told twice, by its answer and by its event, and the
// patch that brought it asked. A writer that found no list or no row to
// patch says changed: a first load out may be from before the event. "always" is for a writer whose row may
// have been ahead of the server (a read's answer, after its message was
// shown read on landing): nothing changes here, yet a fetch out may
// carry the server's older state. "never" is for the patch that runs
// ahead: asked now, the server would answer with the state before it.
export type AskAgain = "changed" | "always" | "never";

export function askAfterPatch(
  queryClient: QueryClient,
  queryKey: readonly unknown[],
  ask: AskAgain,
  changed: boolean,
) {
  if (ask === "always" || (ask === "changed" && changed)) {
    refetchIfInFlight(queryClient, queryKey);
  }
}

// Whether a patch would change any field of the row it is for.
export function differs<Row extends object>(
  row: Row,
  patch: Partial<Row>,
): boolean {
  return Object.entries(patch).some(
    ([field, value]) => row[field as keyof Row] !== value,
  );
}

async function askAgain(queryClient: QueryClient, query: Query) {
  const reask = { started: false, owed: false };
  reasks.set(query, reask);
  if (query.state.data === undefined) await query.fetch().catch(() => {});
  do {
    reask.started = true;
    reask.owed = false;
    await queryClient.invalidateQueries({
      queryKey: query.queryKey,
      exact: true,
    });
  } while (reask.owed);
  reasks.delete(query);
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
