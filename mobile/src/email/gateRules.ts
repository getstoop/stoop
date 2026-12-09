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

// The step after Send link, Resend or Use a different address, from the
// addresses the server answered with; null to ask GetMe instead: the
// server said nothing, or an address is confirmed (elsewhere, meanwhile),
// which may have let the account go.
export function gateAfterChange(email?: { address: string; pendingAddress: string }): EmailGate | null {
  if (!email || email.address) return null;
  return heldGate(email);
}

// Asked again while the gate stands: a server out of reach keeps the step
// up rather than opening onto screens it would refuse.
export function gateAfterAsking(current: EmailGate, asked: Asked): EmailGate {
  if (asked.state === "failed" && emailGateShown(current)) return current;
  return emailGateFor(asked);
}

// What the check button's question found, for the line the step shows
// under it:
//   waiting    still held for the same link.
//   unreached  the server gave no answer.
//   moved      anything else, which the gate itself shows: let go, another
//              address, signed out, or a newer answer than this one.
export type Checked = "waiting" | "unreached" | "moved";

export function checkedFor(before: EmailGate, asked: Asked, newest: boolean): Checked {
  if (!newest) return "moved";
  if (asked.state === "failed") return "unreached";
  const after = emailGateFor(asked);
  return before.state === "sent" && after.state === "sent" && after.address === before.address ? "waiting" : "moved";
}

// A waiting question only ever lifts or redraws the step: an answer that
// is not the account (out of reach, or a sign-out under way that has
// already put the token down) leaves it for the questions that own those.
export function waitingAnswerCounts(asked: Asked): boolean {
  return asked.state === "ready";
}

export function emailGateShown(gate: EmailGate): gate is { state: "add" } | { state: "sent"; address: string } {
  return gate.state === "add" || gate.state === "sent";
}

// The first gate: a session already seen not held asks nothing; else the
// terms gate's answer, or a spinner until the step's own.
export function firstGate(passed: boolean, given: Asked | null): EmailGate {
  if (passed) return { state: "open" };
  return given ? emailGateFor(given) : { state: "loading" };
}

// Every GetMe or change of address is numbered as it is asked
// (api/me.ts nextQuestion): an answer counts only if it was asked after
// the one the gate shows, so an older answer landing late can't undo a
// newer one.
export function answerWins(shownAt: number, at: number): boolean {
  return at > shownAt;
}

// What makes the step ask GetMe again:
//   mount       nothing known yet.
//   refusal     a call or the socket was refused for want of an address.
//   foreground  the app came back (the link may have been opened).
//   ready       the socket is in again.
//   changed     an address changed and the server didn't say to what.
//   retry       a question asked with the step up couldn't reach the server.
//   waiting     the app is open on the sent step (the link may be opened
//               on another device, which nothing else here would notice).
export type Trigger = "mount" | "refusal" | "foreground" | "ready" | "changed" | "retry" | "waiting";

// Whether to ask, given the gate and how many questions are out. One out
// already answers for a refusal or a Ready. A change always asks, and so
// does coming back to the app: a question from before the browser may
// hang or carry the old state, and the newest answer wins anyway.
export function shouldAsk(trigger: Trigger, gate: EmailGate, out: number): boolean {
  if (trigger === "changed") return true;
  if (trigger === "foreground") return emailGateShown(gate) || gate.state === "unchecked";
  if (out > 0) return false;
  switch (trigger) {
    case "mount":
      return gate.state === "loading";
    case "refusal":
      return gate.state === "open" || gate.state === "unchecked";
    case "ready":
      return gate.state === "unchecked";
    case "retry":
      return emailGateShown(gate);
    case "waiting":
      return gate.state === "sent";
  }
}

// How often the sent step asks while the app is open on it.
export const WAITING_GAP_MS = 5000;

// The waits before asking again when a question asked with the step up
// couldn't reach the server (the network still waking on coming back):
// a few, growing, then none until the next return to the app. The held
// account's socket is stopped, so no Ready would prompt it.
const RETRY_GAPS_MS = [1000, 3000, 8000];

// The wait before the next try, or null for none. `tries` is how many
// retries came before this answer; `newest` whether the answer is the
// one the gate now shows. A waiting question starts no retries: the next
// one is its retry.
export function retryGap(
  trigger: Trigger,
  gate: EmailGate,
  asked: Asked,
  newest: boolean,
  tries: number,
): number | null {
  if (trigger === "waiting") return null;
  if (!newest || asked.state !== "failed" || !emailGateShown(gate)) return null;
  return RETRY_GAPS_MS[tries] ?? null;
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
