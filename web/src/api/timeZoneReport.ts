import { deviceTimeZone } from "../core/reminderForm";
import { authClient } from "./clients";

// Tells the server which time zone this device is in, for the time on the
// person's profile. Sent each time the socket opens, so a sign-in and every
// reconnect report it; the server writes only a change. Best-effort: a
// failure is dropped, and a device with no zone name sends nothing.
export function reportTimeZone(): void {
  const timeZone = deviceTimeZone();
  if (!timeZone) return;
  authClient.reportTimeZone({ timeZone }).catch(() => {});
}
