import type { QueryClient } from "@tanstack/react-query";
import { deviceTimeZone } from "../core/reminderForm";
import { useConnectionStore } from "../stores/connection";
import { authClient } from "./clients";
import { userProfileKey } from "./queries";

// Tells the server which time zone this device is in, for the time on the
// person's profile. It goes each time the socket opens, so on sign-in and
// on every reconnect, and again when the page comes back into view in a
// zone other than the last one this tab sent. Best-effort: a failure is
// dropped, and a device with no zone name sends nothing. A report of a
// zone this tab had not had accepted before asks for the person's own
// profile again, so their page, if open, shows the time from the server's
// answer; a report that changes nothing asks for nothing.

export interface TimeZoneReport {
  // The socket opened: report now.
  opened(): void;
  stop(): void;
}

export function startTimeZoneReport(queryClient: QueryClient): TimeZoneReport {
  // The zone this tab last sent; "" until one went, or after one failed.
  let last = "";
  // The zone the server last accepted from this tab.
  let landed = "";

  const send = () => {
    const timeZone = deviceTimeZone();
    if (!timeZone) return;
    last = timeZone;
    authClient
      .reportTimeZone({ timeZone })
      .then(() => {
        if (timeZone === landed) return;
        landed = timeZone;
        const me = useConnectionStore.getState().userId;
        if (me) queryClient.invalidateQueries({ queryKey: userProfileKey(me) });
      })
      .catch(() => {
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
