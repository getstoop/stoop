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

// Reads the status again behind the page's back. It is not a fetch of the
// query: a read that fails changes nothing, so no page shows an error for
// it, and one that lands after a newer answer is dropped.
export async function refreshInstanceStatus(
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
