import { Code, ConnectError } from "@connectrpc/connect";

// Whether ConfirmEmail refused because another account holds the address:
// the marker the server sets beside "This address is already in use by
// another account." (Stoop-Email: taken). The server has dropped the
// pending address by then, so the link can never work.
export function addressTaken(err: unknown): boolean {
  return (
    err instanceof ConnectError &&
    err.code === Code.AlreadyExists &&
    err.metadata.get("stoop-email") === "taken"
  );
}
