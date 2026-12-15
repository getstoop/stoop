import { type RefObject, useCallback, useEffect, useRef } from "react";

// How far beyond what root shows counts as near: a few rows of a picker.
const NEAR = "120px 0px";

// Tells each element registered with observe once it scrolls near what
// root shows, and then forgets it: a list of images loads only what is
// on or near the screen. One observer for the whole list.
export function useNearScreen(root: RefObject<HTMLElement | null>) {
  const observer = useRef<IntersectionObserver | null>(null);
  const waiting = useRef(new Map<Element, () => void>());

  useEffect(() => () => observer.current?.disconnect(), []);

  // Made on first use: an item's effect runs before its list's own.
  return useCallback(
    (element: Element, onNear: () => void) => {
      if (!observer.current) {
        observer.current = new IntersectionObserver(
          (entries) => {
            for (const entry of entries) {
              if (!entry.isIntersecting) continue;
              waiting.current.get(entry.target)?.();
              waiting.current.delete(entry.target);
              observer.current?.unobserve(entry.target);
            }
          },
          { root: root.current, rootMargin: NEAR },
        );
      }
      waiting.current.set(element, onNear);
      observer.current.observe(element);
      return () => {
        waiting.current.delete(element);
        observer.current?.unobserve(element);
      };
    },
    [root],
  );
}
