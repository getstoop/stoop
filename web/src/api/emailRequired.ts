import { Code, ConnectError } from "@connectrpc/connect";
import type { QueryClient } from "@tanstack/react-query";

// Whether the server refused a call because this server requires an email
// address and the account has no confirmed one: the marker the server sets
// beside "Add an email address to carry on." (Stoop-Email: required).
export function needsEmail(err: unknown): boolean {
  return (
    err instanceof ConnectError &&
    err.code === Code.FailedPrecondition &&
    err.metadata.get("stoop-email") === "required"
  );
}

let watching: QueryClient | null = null;

// Held by AppShell while it is mounted: a refusal for want of an address
// asks GetMe again, whose emailRequired brings up the email step.
export function watchEmailRequired(queryClient: QueryClient): () => void {
  watching = queryClient;
  return () => {
    if (watching === queryClient) watching = null;
  };
}

// Called by the API client on every such refusal. Several at once ask once:
// a refetch already on its way is not restarted.
export function emailRequiredRefusal() {
  void watching?.invalidateQueries(
    { queryKey: ["me"] },
    { cancelRefetch: false },
  );
}
