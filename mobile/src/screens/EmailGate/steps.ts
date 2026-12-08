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
