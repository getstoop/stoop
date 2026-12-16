import { useSyncExternalStore } from "react";
import { AccessibilityInfo } from "react-native";

// Whether the phone asks for less motion (Reduce Motion on iOS, Remove
// animations on Android), kept up as the setting changes; Reanimated's
// useReducedMotion reads it once, at launch. Until the phone has answered
// it counts as on, so nothing moves that shouldn't.
let reduced = true;
let watching = false;
const listeners = new Set<() => void>();

function set(next: boolean) {
  reduced = next;
  for (const listener of [...listeners]) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!watching) {
    watching = true;
    AccessibilityInfo.addEventListener("reduceMotionChanged", set);
    AccessibilityInfo.isReduceMotionEnabled().then(set, () => {});
  }
  return () => {
    listeners.delete(listener);
  };
}

export const useReduceMotion = () => useSyncExternalStore(subscribe, () => reduced);
