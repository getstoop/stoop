import { isBot } from "../core/identity";
import { InstanceRole } from "../gen/stoop/auth/v1/auth_pb";
import type { GetInstanceStatusResponse } from "../gen/stoop/instance/v1/instance_pb";
import type { InstanceUser } from "../gen/stoop/instance/v1/user_pb";

// "Require an email address" (Server admin → Accounts). The server is the
// judge of who is held (GetMe's emailRequired); these only decide what a
// page offers or says.

type Status = Pick<
  GetInstanceStatusResponse,
  "requireEmail" | "passwordResetAvailable" | "emailEnabled"
>;

// The rule is in force only while the server can send links: email on and
// a public URL, which is what passwordResetAvailable says.
export function requireEmailInForce(status: Status | undefined): boolean {
  return !!status?.requireEmail && status.passwordResetAvailable;
}

// Whether the rule applies to the signed-in person: never to a server
// admin. Bots have no account page, so they are not asked about here.
export function requireEmailApplies(
  status: Status | undefined,
  serverAdmin: boolean,
): boolean {
  return requireEmailInForce(status) && !serverAdmin;
}

// What the admin card says under its switch while the server can't send
// links: what is missing, email or a public address (the Hosting tab),
// and whether the switch is on, in which case the rule is not in force.
export type RequireEmailNote = {
  missing: "email" | "public-address";
  on: boolean;
} | null;

export function requireEmailNote(status: Status | undefined): RequireEmailNote {
  if (!status || status.passwordResetAvailable) return null;
  return {
    missing: status.emailEnabled ? "public-address" : "email",
    on: status.requireEmail,
  };
}

// How many people turning the rule on would ask for an address: people,
// not bots; not server admins; active; with no confirmed address.
export function peopleWithoutEmail(
  users: readonly InstanceUser[] | undefined,
): number {
  return (users ?? []).filter(
    (user) =>
      !isBot(user.kind) &&
      !user.owner &&
      user.role !== InstanceRole.ADMIN &&
      !user.deactivatedAt &&
      !user.deletedAt &&
      !user.email,
  ).length;
}

// The one line the switch asks with before turning the rule on. The count
// is null when the accounts list could not be read.
export function requireEmailConfirmBody(count: number | null): string {
  const limit = "Their links count against this server's hourly email limit.";
  if (count === null) {
    return `People without an email address will be asked for one. ${limit}`;
  }
  if (count === 0) {
    // Not "everyone has one": the admin asking may have none, and admins
    // are never held.
    return "New accounts will be asked for an email address.";
  }
  // Who will be asked, not who has none: an admin without an address is
  // not counted, and may be looking at their own row.
  const who = count === 1 ? "1 person" : `${count.toLocaleString()} people`;
  return `${who} will be asked for an email address. ${limit}`;
}
