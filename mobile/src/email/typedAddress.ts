// The address typed at the email step when the server asked for a new
// sign-in before taking it, by server ID: the sign-in replaces the session
// and the step mounts again, and the field starts with it. Reading does
// not take it: the step can mount under the sign-in screen and again as
// that screen closes, and the second is the one the person sees. In
// memory only. Forgotten once the person edits the field or cancels,
// once a link is sent, when the session is found ended, on signing out
// of the server, and when the step lets the account go.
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
