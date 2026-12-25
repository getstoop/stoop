import { useEffect, useState } from "react";
import { readSender } from "../api/readSender";

// Tells the server once, as soon as the window has attention, that a
// timeline on screen is read up to `target`; "" for nothing to read. Again
// for each new target, and when focus returns after a failure. `send` has
// to stay the same function from render to render. `marker` is where the
// timeline is shown read to, for a caller that shows a read before the
// server has it: moved back by the server's word, it sends the target again
// (api/readSender.ts).
export function useSendRead(
  target: string,
  send: (target: string) => Promise<void>,
  marker = "",
) {
  const [sender] = useState(readSender);
  useEffect(
    () => sender.show({ target, send, marker }),
    [sender, target, send, marker],
  );
  useEffect(() => {
    document.addEventListener("visibilitychange", sender.run);
    window.addEventListener("focus", sender.run);
    return () => {
      document.removeEventListener("visibilitychange", sender.run);
      window.removeEventListener("focus", sender.run);
    };
  }, [sender]);
}
