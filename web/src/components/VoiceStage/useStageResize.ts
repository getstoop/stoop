import { useState } from "react";

// The stage's height on a phone, where the chat sits under it: a drag
// handle between the two, kept per browser. Double-click goes back to
// the default (42% of the pane).
const HEIGHT_KEY = "stoop.stageHeight";
const MIN_STAGE = 160;
// The twin of the max-height in voice-stage.css, which caps a saved
// height when the pane is smaller than it was.
const MIN_CHAT = 220;

function loadStageHeight(): number | null {
  try {
    const v = Number(localStorage.getItem(HEIGHT_KEY));
    return v >= MIN_STAGE ? v : null;
  } catch {
    return null;
  }
}

export function useStageResize(ref: React.RefObject<HTMLElement | null>) {
  const [height, setHeight] = useState<number | null>(loadStageHeight);
  const onPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    const el = ref.current;
    if (!el) return;
    e.preventDefault();
    const startY = e.clientY;
    const startH = el.getBoundingClientRect().height;
    const paneH = el.parentElement?.getBoundingClientRect().height ?? Infinity;
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const next = Math.min(
        Math.max(MIN_STAGE, startH + (ev.clientY - startY)),
        paneH - MIN_CHAT,
      );
      setHeight(next);
    };
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
      setHeight((h) => {
        try {
          if (h) localStorage.setItem(HEIGHT_KEY, String(Math.round(h)));
        } catch {
          // fine
        }
        return h;
      });
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  };
  const reset = () => {
    setHeight(null);
    try {
      localStorage.removeItem(HEIGHT_KEY);
    } catch {
      // fine
    }
  };
  // Keyboard: arrows nudge by 24px, Home resets.
  const onKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    const el = ref.current;
    if (!el) return;
    const step = e.key === "ArrowDown" ? 24 : e.key === "ArrowUp" ? -24 : 0;
    if (e.key === "Home") {
      e.preventDefault();
      reset();
      return;
    }
    if (!step) return;
    e.preventDefault();
    const paneH = el.parentElement?.getBoundingClientRect().height ?? Infinity;
    const next = Math.min(
      Math.max(MIN_STAGE, el.getBoundingClientRect().height + step),
      paneH - MIN_CHAT,
    );
    setHeight(next);
    try {
      localStorage.setItem(HEIGHT_KEY, String(Math.round(next)));
    } catch {
      // fine
    }
  };
  return { height, onPointerDown, onKeyDown, reset };
}
