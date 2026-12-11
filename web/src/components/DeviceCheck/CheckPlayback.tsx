import { useId } from "react";
import { toggleCheckPlayback } from "../../api/deviceCheck";
import { playbackTime } from "../../api/deviceCheckRules";
import { useDeviceCheckStore } from "../../stores/deviceCheck";
import { PauseIcon, PlayIcon } from "../Icons";

// The recorded test in the camera and microphone check: "How you sound
// to others" over a play or pause button, how far along it is, and the
// time. What it plays is what the loopback's far end received
// (api/deviceCheck.ts); it starts by itself when the recording stops.
export function CheckPlayback() {
  const playing = useDeviceCheckStore((s) => s.playing);
  const positionMs = useDeviceCheckStore((s) => s.positionMs);
  const durationMs = useDeviceCheckStore((s) => s.durationMs);
  const headingId = useId();
  const share = durationMs > 0 ? Math.min(1, positionMs / durationMs) : 0;
  return (
    <section className="device-check-playback" aria-labelledby={headingId}>
      <h3 id={headingId} className="device-check-heading">
        How you sound to others
      </h3>
      <div className="device-check-player">
        <button
          type="button"
          className="primary device-check-play"
          aria-label={playing ? "Pause" : "Play"}
          onClick={toggleCheckPlayback}
        >
          {playing ? <PauseIcon /> : <PlayIcon />}
        </button>
        <span
          role="progressbar"
          className="device-check-progress"
          aria-label="Playback"
          aria-valuemin={0}
          aria-valuemax={Math.round(durationMs / 1000)}
          aria-valuenow={Math.floor(positionMs / 1000)}
        >
          <span style={{ width: `${share * 100}%` }} />
        </span>
        <span className="device-check-time muted small">
          {playbackTime(positionMs, durationMs)}
        </span>
      </div>
    </section>
  );
}
