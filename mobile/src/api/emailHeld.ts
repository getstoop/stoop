import { Code, ConnectError, type Interceptor } from "@connectrpc/connect";

// A server refusing a call because the account needs a confirmed email
// address first (internal/auth: FailedPrecondition, "Stoop-Email:
// required"). Every client with a session reports such refusals here, by
// origin, and the email gate (src/email/EmailGated.tsx) asks GetMe again.

type Listener = () => void;

const listeners = new Map<string, Set<Listener>>();

export function heldForEmail(err: unknown): boolean {
  return (
    err instanceof ConnectError &&
    err.code === Code.FailedPrecondition &&
    err.metadata.get("stoop-email") === "required"
  );
}

export function onEmailHeld(origin: string, listener: Listener): () => void {
  let set = listeners.get(origin);
  if (!set) {
    set = new Set();
    listeners.set(origin, set);
  }
  set.add(listener);
  return () => {
    set.delete(listener);
    if (set.size === 0) listeners.delete(origin);
  };
}

export function noteRefusal(origin: string, err: unknown) {
  if (!heldForEmail(err)) return;
  for (const listener of [...(listeners.get(origin) ?? [])]) listener();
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
