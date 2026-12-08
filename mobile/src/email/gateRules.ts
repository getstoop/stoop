// What a server's layout shows for the email step (EmailGated.tsx):
//   loading    the account is being asked for.
//   add        the step, for an account held with no address waiting.
//   sent       the step, with a link sent to `address`.
//   open       the server's screens: the account isn't held.
//   unchecked  the server's screens, with no answer (as the terms gate's).
export type EmailGate =
  | { state: "loading" }
  | { state: "add" }
  | { state: "sent"; address: string }
  | { state: "open" }
  | { state: "unchecked" };

// The answer to GetMe (api/me.ts loadSignedInMe), as far as the gate reads it.
export type Asked =
  | { state: "ready"; emailRequired: boolean; email?: { pendingAddress: string } }
  | { state: "ended" }
  | { state: "failed" };

export function emailGateFor(asked: Asked): EmailGate {
  if (asked.state !== "ready") return { state: "unchecked" };
  if (!asked.emailRequired) return { state: "open" };
  return heldGate(asked.email);
}

// The step for a held account with these addresses: after GetMe, Send
// link or Use a different address.
export function heldGate(email?: { pendingAddress: string }): EmailGate {
  return email?.pendingAddress ? { state: "sent", address: email.pendingAddress } : { state: "add" };
}

// Asked again while the gate stands: a server out of reach keeps the step
// up rather than opening onto screens it would refuse.
export function gateAfterAsking(current: EmailGate, asked: Asked): EmailGate {
  if (asked.state === "failed" && emailGateShown(current)) return current;
  return emailGateFor(asked);
}

export function emailGateShown(gate: EmailGate): gate is { state: "add" } | { state: "sent"; address: string } {
  return gate.state === "add" || gate.state === "sent";
}

// Sessions seen not held while the app has run, by sessionKey, so coming
// back to a server asks nothing. Unlike the terms, a hold can come back
// (the setting turned on, the address removed): a refusal forgets it.
const passed = new Set<string>();

export function markPassed(session: string) {
  passed.add(session);
}

export function forgetPassed(session: string) {
  passed.delete(session);
}

export function hasPassed(session: string): boolean {
  return passed.has(session);
}
