import { type ReactNode, type RefObject, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";

// The height a suggestion list may take, and its gap from the field.
const TALLEST = 320;
const GAP = 4;
const EDGE = 8;

// Holds a suggestion list for a field inside a scrolling parent, which
// would clip it: fixed to the viewport, as wide as the field, above it as
// the composer's list is, or below where there is more room. It follows
// the field as the page scrolls or the field grows.
export function FloatingSuggest({
  anchor,
  children,
}: {
  anchor: RefObject<HTMLElement | null>;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);

  // After each render, since typing can grow the field.
  useLayoutEffect(() => {
    const place = () => {
      const box = ref.current;
      const field = anchor.current?.getBoundingClientRect();
      if (!box || !field) return;
      const above = field.top - GAP - EDGE;
      const below = window.innerHeight - field.bottom - GAP - EDGE;
      const over = above >= TALLEST || above >= below;
      box.style.left = `${field.left}px`;
      box.style.width = `${field.width}px`;
      box.style.maxHeight = `${Math.min(TALLEST, over ? above : below)}px`;
      box.style.top = over ? "auto" : `${field.bottom + GAP}px`;
      box.style.bottom = over
        ? `${window.innerHeight - field.top + GAP}px`
        : "auto";
    };
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  });

  return createPortal(
    <div ref={ref} className="floating-suggest">
      {children}
    </div>,
    document.body,
  );
}
