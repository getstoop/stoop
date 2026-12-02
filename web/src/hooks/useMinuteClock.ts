import { useEffect, useState } from "react";
import { untilNextMinute } from "../core/dates";

// The time now, renewed as the clock turns each minute, so a time of day
// on screen keeps up while the page stays open.
export function useMinuteClock(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setTimeout(
      () => setNow(new Date()),
      untilNextMinute(now),
    );
    return () => window.clearTimeout(timer);
  }, [now]);
  return now;
}
