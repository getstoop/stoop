import { useVoiceStore } from "../stores/voice";

// Tells the server the person is using this page, so their other devices
// get no push meanwhile (docs/architecture/realtime.md → The active
// report). Input on the page counts, at most one report a minute, and the
// first input after the socket opens reports at once. Being in a call
// here counts too: a report on joining and once a minute until it ends,
// with no input needed. Nothing is sent while the person is away.

const EVERY_MS = 60_000;

// Clicks start with a pointerdown. Scrolling counts by the wheel, keys
// and touches that do it, never by the scroll event: the message list
// scrolls itself as messages arrive, with nobody there. Captured, so a
// handler that stops an event still lets it count.
const INPUT = [
  "keydown",
  "pointermove",
  "pointerdown",
  "wheel",
  "touchstart",
] as const;
const LISTEN = { capture: true, passive: true } as const;

export interface ActiveReport {
  // The socket opened: the next input reports, and a call reports now.
  opened(): void;
  stop(): void;
}

// send reports once and says whether it went out; one that could not
// (the socket closed) does not count as sent.
export function startActiveReport(send: () => boolean): ActiveReport {
  // When the last report went out on this socket; null for none yet.
  let lastSent: number | null = null;
  const report = () => {
    if (send()) lastSent = Date.now();
  };

  const onInput = () => {
    if (lastSent === null || Date.now() - lastSent >= EVERY_MS) report();
  };
  for (const name of INPUT) window.addEventListener(name, onInput, LISTEN);

  let callTimer: ReturnType<typeof setInterval> | undefined;
  const followCall = () => {
    const inCall = useVoiceStore.getState().connection?.status === "connected";
    if (inCall && callTimer === undefined) {
      report();
      callTimer = setInterval(report, EVERY_MS);
    } else if (!inCall && callTimer !== undefined) {
      clearInterval(callTimer);
      callTimer = undefined;
    }
  };
  followCall();
  const unwatchVoice = useVoiceStore.subscribe(followCall);

  return {
    opened() {
      lastSent = null;
      if (callTimer !== undefined) report();
    },
    stop() {
      for (const name of INPUT)
        window.removeEventListener(name, onInput, LISTEN);
      unwatchVoice();
      clearInterval(callTimer);
      callTimer = undefined;
    },
  };
}
