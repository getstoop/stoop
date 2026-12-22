import { Code, ConnectError } from "@connectrpc/connect";

// How a request that keeps something current is tried again: a second
// after the first failure, the wait doubling up to RETRY_CAP_MS, for as
// long as the failure is one that can pass (retryable). Shared by a
// channel log's catch-up and refresh (api/channelLogCatchUp.ts,
// api/channelLog.ts) and a place's read (api/readSender.ts). Kept apart
// from the modules that send requests, which build a transport as they
// load, so the pure ones can use it under test.
export const RETRY_BASE_MS = 1000;
export const RETRY_CAP_MS = 15_000;

// Refusals that will not change by asking again: no access, no such
// thing, signed out, a bad request.
const FINAL = new Set([
  Code.PermissionDenied,
  Code.NotFound,
  Code.Unauthenticated,
  Code.InvalidArgument,
]);

export const retryable = (err: unknown) =>
  !(err instanceof ConnectError && FINAL.has(err.code));
