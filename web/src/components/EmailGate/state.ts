import type { MyEmail } from "../../gen/stoop/auth/v1/auth_pb";

// Which face of the email step shows:
// - address: the field and Send link;
// - sent: an address is waiting for its link;
// - confirm: the server refused Send link for want of a recent sign-in;
// - delete: the person asked to delete their account instead.
export type GateStep = "address" | "sent" | "confirm" | "delete";

export function gateStep({
  email,
  editing,
  needsConfirm,
  deleting,
}: {
  email: MyEmail | undefined;
  // "Use a different address" was pressed with one already waiting.
  editing: boolean;
  needsConfirm: boolean;
  deleting: boolean;
}): GateStep {
  if (deleting) return "delete";
  if (needsConfirm) return "confirm";
  if (email?.pendingAddress && !editing) return "sent";
  return "address";
}
