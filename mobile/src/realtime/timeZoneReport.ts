import { deviceTimeZone } from "@stoop/core/reminderForm";
import { AppState } from "react-native";

export type TimeZoneReport = {
  // The socket has opened: report now.
  opened: () => void;
  stop: () => void;
};

// Tells one server which time zone this phone is in, for the time on the
// person's profile (docs/architecture/identity.md → Local time). The rule
// is web's (web/src/api/timeZoneReport.ts): it goes each time the socket
// opens, and again when the app comes back to the front in a zone other
// than the last one sent, which a socket that stayed open (the app
// switcher, a call's server) would not say. Best-effort: a failure is
// dropped and tried again on the next return, and a phone with no zone
// name sends nothing. Unlike web, nothing is asked for again after a
// report lands: the profile screen loads each time it comes to the front.
export function reportTimeZone(send: (timeZone: string) => Promise<unknown>): TimeZoneReport {
  // The zone last sent; "" until one went, or after one failed.
  let last = "";
  const report = () => {
    const timeZone = deviceTimeZone();
    if (!timeZone) return;
    last = timeZone;
    send(timeZone).catch(() => {
      if (last === timeZone) last = "";
    });
  };
  const sub = AppState.addEventListener("change", (state) => {
    if (state !== "active") return;
    const timeZone = deviceTimeZone();
    if (timeZone && timeZone !== last) report();
  });
  return { opened: report, stop: () => sub.remove() };
}
