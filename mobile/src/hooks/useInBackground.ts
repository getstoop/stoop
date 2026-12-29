import { useEffect, useState } from "react";
import { AppState } from "react-native";

// Whether the app is in the background. "inactive" (the app switcher, a
// system sheet) counts as not: the screen may still be seen.
export function useInBackground(): boolean {
  const [inBackground, setInBackground] = useState(AppState.currentState === "background");
  useEffect(() => {
    const sub = AppState.addEventListener("change", (appState) => setInBackground(appState === "background"));
    return () => sub.remove();
  }, []);
  return inBackground;
}
