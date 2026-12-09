import { Code, ConnectError, type Interceptor } from "@connectrpc/connect";

// A server refusing a call because the account needs a confirmed email
// address first (internal/auth: FailedPrecondition, "Stoop-Email:
// required"), or closing its socket for that (realtime/socket.ts). Each
// is reported here by origin, and the email gate (src/email/EmailGated.tsx)
// asks GetMe again. The gate reports in turn when it finds the account no
// longer held, and a socket waiting on that dials again.

type Listener = () => void;

const held = new Map<string, Set<Listener>>();
const released = new Map<string, Set<Listener>>();
// Origins reported held and not yet released, for a gate that mounts
// after the report.
const heldNow = new Set<string>();

function listen(map: Map<string, Set<Listener>>, origin: string, listener: Listener): () => void {
  let set = map.get(origin);
  if (!set) {
    set = new Set();
    map.set(origin, set);
  }
  set.add(listener);
  return () => {
    set.delete(listener);
    if (set.size === 0) map.delete(origin);
  };
}

function tell(map: Map<string, Set<Listener>>, origin: string) {
  for (const listener of [...(map.get(origin) ?? [])]) listener();
}

export function heldForEmail(err: unknown): boolean {
  return (
    err instanceof ConnectError &&
    err.code === Code.FailedPrecondition &&
    err.metadata.get("stoop-email") === "required"
  );
}

export function onEmailHeld(origin: string, listener: Listener): () => void {
  return listen(held, origin, listener);
}

export function noteEmailHeld(origin: string) {
  heldNow.add(origin);
  tell(held, origin);
}

export function isEmailHeld(origin: string): boolean {
  return heldNow.has(origin);
}

export function noteRefusal(origin: string, err: unknown) {
  if (heldForEmail(err)) noteEmailHeld(origin);
}

export function onEmailReleased(origin: string, listener: Listener): () => void {
  return listen(released, origin, listener);
}

export function noteEmailReleased(origin: string) {
  heldNow.delete(origin);
  tell(released, origin);
}

export function emailHeldInterceptor(origin: string): Interceptor {
  return (next) => async (req) => {
    try {
      return await next(req);
    } catch (err) {
      noteRefusal(origin, err);
      throw err;
    }
  };
}
