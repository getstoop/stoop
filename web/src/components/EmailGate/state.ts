import type { MyEmail } from "../../gen/stoop/auth/v1/auth_pb";

// Which face of the email step shows:
// - address: the field and Send link;
// - sent: an address is waiting for its link;
// - confirm: the sign-in is too old to add an address (or the server
//   refused Send link for want of a recent one);
// - delete: the person asked to delete their account instead.
export type GateStep = "address" | "sent" | "confirm" | "delete";

export function gateStep({
  email,
  editing,
  needsConfirm,
  oldSignIn,
  deleting,
}: {
  email: MyEmail | undefined;
  // "Use a different address" was pressed with one already waiting.
  editing: boolean;
  // Refused for want of a recent sign-in: the race the check below misses.
  needsConfirm: boolean;
  // The sign-in is older than the recent-sign-in window (useRecentSignIn).
  oldSignIn: boolean;
  deleting: boolean;
}): GateStep {
  if (deleting) return "delete";
  // Resend needs no recent sign-in, so a link already out stays in view.
  if (email?.pendingAddress && !editing) return "sent";
  if (needsConfirm || oldSignIn) return "confirm";
  return "address";
}
