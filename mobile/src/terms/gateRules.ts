import { TERMS_VERSION, termsGate } from "@stoop/core/terms";

// What a server's layout shows in place of, or around, its screens
// (TermsGated.tsx):
//   loading    the account is being asked for; nothing of the server yet.
//   first      the gate, for an account that has accepted no terms.
//   changed    the gate, for one that accepted an older version.
//   open       the server's screens: this account accepted these terms.
//   unchecked  the server's screens, with no answer: the sign-in has
//              ended or the server couldn't be reached, which those
//              screens say themselves. The gate needs a real answer to
//              show, so this is asked again when the server is next in
//              reach.
export type Gate = "loading" | "first" | "changed" | "open" | "unchecked";

// The answer to "who is signed in" (api/me.ts loadSignedInMe), as far as
// the gate reads it.
export type Asked =
  | { state: "ready"; user: { acceptedTermsVersion: number } }
  | { state: "ended" }
  | { state: "failed" };

export function gateFor(asked: Asked, bundledVersion: number = TERMS_VERSION): Gate {
  if (asked.state !== "ready") return "unchecked";
  const gate = termsGate(asked.user.acceptedTermsVersion, bundledVersion);
  return gate === "accepted" ? "open" : gate;
}

// Whether the gate stands in place of the server's screens.
export function gateShown(gate: Gate): gate is "first" | "changed" {
  return gate === "first" || gate === "changed";
}

// The sessions known to have accepted the bundled terms while the app has
// been running, by sessionKey (servers/sessionKey.ts), so coming back to
// a server from another asks nothing and shows no spinner. Acceptance
// only moves forward on the server, so a session here stays accepted; a
// new sign-in is another session, and is asked about.
const passed = new Set<string>();

export function markPassed(session: string) {
  passed.add(session);
}

export function hasPassed(session: string): boolean {
  return passed.has(session);
}
