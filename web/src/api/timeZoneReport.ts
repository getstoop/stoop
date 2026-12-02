import { deviceTimeZone } from "../core/reminderForm";
import { authClient } from "./clients";

// Tells the server which time zone this device is in, for the time on the
// person's profile. It goes each time the socket opens, so on sign-in and
// on every reconnect, and again when the page comes back into view in a
// zone other than the last one this tab sent. Best-effort: a failure is
// dropped, and a device with no zone name sends nothing.

export interface TimeZoneReport {
  // The socket opened: report now.
  opened(): void;
  stop(): void;
}

export function startTimeZoneReport(): TimeZoneReport {
  // The zone this tab last sent; "" until one went, or after one failed.
  let last = "";

  const send = () => {
    const timeZone = deviceTimeZone();
    if (!timeZone) return;
    last = timeZone;
    authClient.reportTimeZone({ timeZone }).catch(() => {
      if (last === timeZone) last = "";
    });
  };

  const onVisible = () => {
    if (document.visibilityState !== "visible") return;
    const timeZone = deviceTimeZone();
    if (timeZone && timeZone !== last) send();
  };
  document.addEventListener("visibilitychange", onVisible);

  return {
    opened: send,
    stop: () => document.removeEventListener("visibilitychange", onVisible),
  };
}
