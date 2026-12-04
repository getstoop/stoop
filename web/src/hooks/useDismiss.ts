import { useEffect, useRef } from "react";

// Closes a panel fixed to the viewport the way the voice controls'
// popovers close (VoiceVolume, DeviceMenu): Escape, a press or focus
// outside `ref` (the button and its panel), or a scroll anywhere but in
// the panel itself, which would leave a fixed panel behind the thing it
// hangs from; a panel taller than a phone's screen scrolls. So opening
// one closes any other, by pointer or keyboard. Listens only while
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
    const onFocus = (e: FocusEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node))
        latest.current();
    };
    const onScroll = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) latest.current();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("focusin", onFocus);
    window.addEventListener("scroll", onScroll, true);
    const t = setTimeout(() => window.addEventListener("mousedown", onClick));
    return () => {
      clearTimeout(t);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("focusin", onFocus);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("mousedown", onClick);
    };
  }, [open, ref]);
}
