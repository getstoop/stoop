import { timeInZone } from "../../core/dates";
import { useMinuteClock } from "../../hooks/useMinuteClock";
import { ClockIcon } from "../Icons";

// What time it is for the person, in the handle row: "· 4:12 PM local
// time", in the reader's locale from the person's zone. Nothing when the
// profile carries no zone (the server sends none while their switch is
// off, nor for a bot or a deleted account).
export function LocalTime({ timeZone }: { timeZone: string }) {
  const now = useMinuteClock();
  const time = timeZone ? timeInZone(now, timeZone) : "";
  if (!time) return null;
  return (
    <span className="user-profile-local-time">
      <span aria-hidden="true">·</span>
      <span className="user-profile-clock">
        <ClockIcon />
        {time} local time
      </span>
    </span>
  );
}
