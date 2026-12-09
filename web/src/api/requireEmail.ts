import type { GetInstanceStatusResponse } from "../gen/stoop/instance/v1/instance_pb";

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

// What the switch asks with before turning the rule on. It says what will
// happen and gives no count: a number that leaves out admins would not
// match the accounts list the admin is looking at.
export const REQUIRE_EMAIL_CONFIRM_BODY =
  "People without a confirmed email address will be asked for one before they can use the server. Server admins are never asked. The links count against this server's hourly email limit.";
