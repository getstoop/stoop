import { untilNextMinute } from "@stoop/core/dates";
import { useEffect, useState } from "react";
import { AppState } from "react-native";

// The time now, renewed as the clock turns each minute and on coming
// back to the app, whose timers stop in the background.
export function useMinuteClock(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setTimeout(() => setNow(new Date()), untilNextMinute(now));
    return () => clearTimeout(timer);
  }, [now]);
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") setNow(new Date());
    });
    return () => sub.remove();
  }, []);
  return now;
}
