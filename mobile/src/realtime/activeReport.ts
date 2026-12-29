import { AppState } from "react-native";
import type { ClientEventInit } from "./socket";

// How often a socket says the person is still here while they are.
export const REPORT_EVERY_MS = 60_000;

const ACTIVE: ClientEventInit = { payload: { case: "active", value: {} } };

export type ActiveReport = {
  // The socket has opened: report now, and the minute starts again.
  opened: () => void;
  stop: () => void;
};

// Tells one server, over its socket, that the person is using this phone
// (docs/architecture/realtime.md → The active report), so that server
// sends no push to their other devices meanwhile. Use is the app being in
// front, or a voice call on this server, which counts even while the app
// is not. It reports when the socket opens, when the app comes back to the
// front with the socket still open, and then once a minute; a report the
// socket dropped because it was not open is followed by one as soon as it
// opens, so a reconnect never waits out the minute. Both are read at each
// report, never held. Nothing here keeps a socket open: which ones the
// background closes is RealtimeProvider's.
export function reportActive(send: (event: ClientEventInit) => void, inCall: () => boolean): ActiveReport {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const report = () => {
    clearTimeout(timer);
    if (stopped) return;
    if (AppState.currentState === "active" || inCall()) send(ACTIVE);
    timer = setTimeout(report, REPORT_EVERY_MS);
  };
  // "inactive" (the app switcher, a system sheet) keeps the socket open,
  // so coming back from it is a return to the front this has to see.
  const sub = AppState.addEventListener("change", (state) => {
    if (state === "active") report();
  });
  return {
    opened: report,
    stop: () => {
      stopped = true;
      clearTimeout(timer);
      sub.remove();
    },
  };
}
