import { useRouterState } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { useEmojiWindowStore } from "../stores/emojiWindow";
import { EmojiWindow } from "./EmojiWindow";

// Shows the Emoji window while it is asked for (stores/emojiWindow.ts).
// Mounted at the root route. A move to another page closes it, so it
// never stands over a page it was not opened on.
export function EmojiWindowHost() {
  const open = useEmojiWindowStore((s) => s.open);
  const close = useEmojiWindowStore((s) => s.close);
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const was = useRef(pathname);
  useEffect(() => {
    if (was.current !== pathname) {
      was.current = pathname;
      close();
    }
  }, [pathname, close]);
  if (!open) return null;
  return <EmojiWindow onClose={close} />;
}
