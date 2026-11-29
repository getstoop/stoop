import { setScreenMicrophone, stopRecording } from "../../api/recording";
import { clipProgress, clock } from "../../core/clips";
import { useRecorderStore } from "../../stores/recorder";
import { StopIcon } from "../Icons";
import { Tooltip } from "../Tooltip";
import { MicIcon } from "../VoiceIcons";

// What the microphone's switch says in each state of the microphone.
const MICROPHONE = {
  on: "Mute microphone",
  muted: "Unmute microphone",
  none: "No microphone",
};

// A screen recording under way, floating over the app wherever the
// member has gone: a dot, what is being recorded and for where, the time
// ("1:07 of 5:00", the last thirty seconds counted down in the accent
// colour), the microphone's switch and Stop. It takes no focus and
// covers nothing but itself. The start and the end are spoken through
// the announcer (api/recording.ts), so the ticking time is not a live
// region.
export function ScreenPill() {
  const live = useRecorderStore((s) => s.recording?.state === "recording");
  const where = useRecorderStore((s) => s.recording?.place?.label);
  const microphone = useRecorderStore((s) => s.recording?.microphone ?? "none");
  const limitMs = useRecorderStore((s) => s.recording?.limitMs ?? 0);
  // Whole seconds, so it renders once a second and not per tick.
  const seconds = useRecorderStore((s) =>
    Math.floor((s.recording?.elapsedMs ?? 0) / 1000),
  );
  const { elapsed, left, closing } = clipProgress(seconds * 1000, limitMs);
  return (
    <section className="screen-pill popover" aria-label="Screen recording">
      <span
        className={`recorder-dot ${live ? "live" : ""}`}
        aria-hidden="true"
      />
      <span className="screen-pill-words">
        <strong>Recording your screen</strong>
        {where && <span className="screen-pill-place">for {where}</span>}
      </span>
      <span className="screen-pill-time">
        <span role="timer" aria-label="Recorded">
          {clock(elapsed)}
        </span>{" "}
        {closing ? (
          <span className="screen-pill-closing">{clock(left)} left</span>
        ) : (
          <span>of {clock(limitMs / 1000)}</span>
        )}
      </span>
      <Tooltip text={MICROPHONE[microphone]} describes={false}>
        <button
          type="button"
          className="icon-button screen-pill-mic"
          aria-label={MICROPHONE[microphone]}
          aria-disabled={microphone === "none" || undefined}
          onClick={() => setScreenMicrophone(microphone === "muted")}
        >
          <MicIcon off={microphone !== "on"} />
        </button>
      </Tooltip>
      <button
        type="button"
        className="primary screen-pill-stop"
        aria-disabled={!live || undefined}
        onClick={stopRecording}
      >
        <StopIcon />
        Stop
      </button>
    </section>
  );
}
