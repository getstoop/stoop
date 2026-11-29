import { discardRecording, stopRecording } from "../../api/recording";
import { clock } from "../../core/clips";
import { useRecorderStore } from "../../stores/recorder";
import { StopIcon } from "../Icons";
import { MicMenu } from "./MicMenu";
import { RecordingLevel } from "./RecordingLevel";

// The limit's last stretch, counted down.
const COUNTDOWN_MS = 30_000;

// The strip above the composer's words while a clip is being recorded
// there: the microphone menu, a dot, the time so far, the live level,
// the limit, Discard and Stop. The limit turns into a countdown, in the
// accent colour, for its last thirty seconds. The composer draws it only
// for its own recording; the start and the end are spoken through the
// announcer (api/recording.ts), so the ticking time is not a live region.
// The strip goes when the recording ends, and focus inside it would go
// with it: onStop and onDiscard let the composer put focus somewhere.
export function RecordingStrip({
  onStop,
  onDiscard,
}: {
  onStop?: () => void;
  onDiscard?: () => void;
}) {
  const state = useRecorderStore((s) => s.recording?.state);
  const deviceId = useRecorderStore((s) => s.recording?.deviceId);
  const limitMs = useRecorderStore((s) => s.recording?.limitMs ?? 0);
  // Whole seconds, so the strip renders once a second and not per sample.
  const elapsed = useRecorderStore((s) =>
    Math.floor((s.recording?.elapsedMs ?? 0) / 1000),
  );
  if (!state) return null;
  const left = Math.max(0, Math.ceil(limitMs / 1000) - elapsed);
  const closing = state !== "starting" && left * 1000 <= COUNTDOWN_MS;
  return (
    // biome-ignore lint/a11y/useSemanticElements: a group of controls inside the composer's form, not a fieldset of fields
    <div className="recorder-strip" role="group" aria-label="Voice clip">
      {state !== "starting" && <MicMenu deviceId={deviceId} />}
      <span
        className={`recorder-dot ${state === "recording" ? "live" : ""}`}
        aria-hidden="true"
      />
      {state === "starting" ? (
        <span className="recorder-waiting">Waiting for the microphone…</span>
      ) : (
        <>
          <span className="recorder-time" role="timer" aria-label="Recorded">
            {clock(elapsed)}
          </span>
          <RecordingLevel />
          <span className={`recorder-limit ${closing ? "closing" : ""}`}>
            {closing ? `${clock(left)} left` : `${clock(limitMs / 1000)} max`}
          </span>
        </>
      )}
      <button
        type="button"
        className="chip"
        onClick={() => {
          discardRecording();
          onDiscard?.();
        }}
      >
        Discard
      </button>
      {state !== "starting" && (
        <button
          type="button"
          className="primary recorder-stop"
          disabled={state === "stopping"}
          onClick={() => {
            stopRecording();
            onStop?.();
          }}
        >
          <StopIcon />
          Stop
        </button>
      )}
    </div>
  );
}
