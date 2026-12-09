// The address typed at the email step when the server asked for a new
// sign-in before taking it, by server ID: the sign-in replaces the session
// and the step mounts again, and the field starts with it. In memory
// only. Forgotten once a link is sent, on signing out of the server, and
// when the step lets the account go.
const typed = new Map<string, string>();

export function keepTyped(server: string, address: string) {
  typed.set(server, address);
}

export function typedFor(server: string): string {
  return typed.get(server) ?? "";
}

export function forgetTyped(server: string) {
  typed.delete(server);
}
