import { useEffect } from "react";
import { hasAttention } from "../api/notifications";

// Tells the server once, as soon as the window has attention, that a
// timeline on screen is read up to `target`; "" for nothing to read. Again
// for each new target, and when focus returns after a failure. `send` has
// to stay the same function from render to render.
export function useSendRead(
  target: string,
  send: (target: string) => Promise<void>,
) {
  useEffect(() => {
    if (!target) return;
    let done = false;
    const run = () => {
      if (done || !hasAttention()) return;
      done = true;
      send(target).catch(() => {
        done = false;
      });
    };
    run();
    document.addEventListener("visibilitychange", run);
    window.addEventListener("focus", run);
    return () => {
      document.removeEventListener("visibilitychange", run);
      window.removeEventListener("focus", run);
    };
  }, [target, send]);
}
