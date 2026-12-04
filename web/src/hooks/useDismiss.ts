import { useEffect, useRef } from "react";

// Closes a panel fixed to the viewport the way the voice controls'
// popovers close (VoiceVolume, VoiceDevices): Escape, a press outside
// `ref` (the button and its panel), or a scroll anywhere, which would
// leave a fixed panel behind the thing it hangs from. Listens only while
// open; the press is listened for from the next task, so the click that
// opened the panel does not close it.
export function useDismiss(
  open: boolean,
  ref: React.RefObject<HTMLElement | null>,
  close: () => void,
) {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") latest.current();
    };
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node))
        latest.current();
    };
    const onScroll = () => latest.current();
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    const t = setTimeout(() => window.addEventListener("mousedown", onClick));
    return () => {
      clearTimeout(t);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("mousedown", onClick);
    };
  }, [open, ref]);
}
