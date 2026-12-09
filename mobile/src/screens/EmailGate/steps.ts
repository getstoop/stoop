import { tabRow } from "../../call/callBar";

// Which of the email step's screens shows: the gate's state, unless the
// server has said the sign-in is too old to change the address, which
// only a new sign-in clears.
export type Step = "add" | "sent" | "confirm";

export function stepFor(gate: "add" | "sent", confirming: boolean): Step {
  return confirming ? "confirm" : gate;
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
