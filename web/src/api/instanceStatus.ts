import { equals } from "@bufbuild/protobuf";
import type { QueryClient } from "@tanstack/react-query";
import {
  type GetInstanceStatusResponse,
  GetInstanceStatusResponseSchema,
} from "../gen/stoop/instance/v1/instance_pb";

export const INSTANCE_STATUS_KEY = ["instance-status"] as const;

// The status to keep after a read: the object already held when the
// answer says the same, so nothing that reads it renders again.
export function keepUnchangedStatus(
  held: GetInstanceStatusResponse | undefined,
  next: GetInstanceStatusResponse,
): GetInstanceStatusResponse {
  return held && equals(GetInstanceStatusResponseSchema, held, next)
    ? held
    : next;
}

// The refresh under way for a client, and whether another was asked for
// while it ran.
const refreshes = new WeakMap<
  QueryClient,
  { done: Promise<void>; again: boolean }
>();

// Reads the status again behind the page's back. It is not a fetch of the
// query: a read that fails changes nothing, so no page shows an error for
// it, and one that lands after a newer answer is dropped. One runs at a
// time; asked for again meanwhile, it reads once more when it is done, so
// two refreshes never race each other.
export function refreshInstanceStatus(
  queryClient: QueryClient,
  read: () => Promise<GetInstanceStatusResponse>,
): Promise<void> {
  const running = refreshes.get(queryClient);
  if (running) {
    running.again = true;
    return running.done;
  }
  const refresh = { done: Promise.resolve(), again: false };
  refresh.done = (async () => {
    do {
      refresh.again = false;
      await readOnce(queryClient, read);
    } while (refresh.again);
    refreshes.delete(queryClient);
  })();
  refreshes.set(queryClient, refresh);
  return refresh.done;
}

async function readOnce(
  queryClient: QueryClient,
  read: () => Promise<GetInstanceStatusResponse>,
): Promise<void> {
  const started = Date.now();
  let next: GetInstanceStatusResponse;
  try {
    next = await read();
  } catch {
    return;
  }
  const state = queryClient.getQueryState(INSTANCE_STATUS_KEY);
  if (state && state.dataUpdatedAt > started) return;
  queryClient.setQueryData<GetInstanceStatusResponse>(
    INSTANCE_STATUS_KEY,
    (held) => keepUnchangedStatus(held, next),
  );
}
