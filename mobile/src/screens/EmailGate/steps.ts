import { tabRow } from "../../call/callBar";
import type { Checked } from "../../email/gateRules";

// Which of the email step's screens shows: the gate's state, unless the
// server has said the sign-in is too old to change the address, which
// only a new sign-in clears. `editing`: Use a different address opened
// the field over a link still out, which stays good until another is sent.
export type Step = "add" | "sent" | "confirm";

export function stepFor(gate: "add" | "sent", confirming: boolean, editing: boolean): Step {
  if (confirming) return "confirm";
  return gate === "sent" && editing ? "add" : gate;
}

// Whether the step opens on the field: with an address kept from before
// a Sign in again, so it is in view even over a link still out.
export function startsEditing(kept: string): boolean {
  return kept !== "";
}

// Whether the field has a way back: only to a link still out.
export function canCancel(gate: "add" | "sent", step: Step): boolean {
  return gate === "sent" && step === "add";
}

// The line over the buttons that says how the last action went: an error,
// or a note that it went through.
export type Line = { kind: "error" | "note"; text: string };

// What the check button's answer says; nothing when the gate shows it.
// `unreached` is the step's own words for a server out of reach.
export function checkedLine(checked: Checked, unreached: string): Line | null {
  if (checked === "waiting") return { kind: "note", text: "Not confirmed yet." };
  if (checked === "unreached") return { kind: "error", text: unreached };
  return null;
}

// Send link waits for something typed; the server judges the rest.
export function canSend(address: string): boolean {
  return address.trim() !== "";
}

// Whether the step shows the server switcher row: as the tabs do, with
// more than one server saved. Never the call bar in its place: the step
// holds the server's screens, the call's room among them, so the row
// stays the way to the call's server.
export function chipShown(servers: number): boolean {
  return tabRow(false, servers) === "chip";
}
