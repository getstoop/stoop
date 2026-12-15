import { useSyncExternalStore } from "react";

// Whether the system asks for less motion: custom emoji then show their
// still copy everywhere. One query shared by every caller.
const query =
  typeof matchMedia === "function"
    ? matchMedia("(prefers-reduced-motion: reduce)")
    : null;

const subscribe = (onChange: () => void) => {
  query?.addEventListener("change", onChange);
  return () => query?.removeEventListener("change", onChange);
};

export function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribe, () => !!query?.matches);
}
