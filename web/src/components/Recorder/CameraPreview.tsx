import { useEffect, useRef } from "react";
import { clipProgress, clock } from "../../core/clips";
import { useRecorderStore } from "../../stores/recorder";
import { MicIcon } from "../VoiceIcons";
import { RecordingLevel } from "./RecordingLevel";

// The camera's picture in the camera clip's dialog, mirrored as your
// own tile is in a voice room (the clip itself is not). Over it, the
// microphone's level, so a pick can be seen to work, and while it
// records a dot and the time. Before the camera is open, or when it
// could not be opened, the frame says so.
export function CameraPreview() {
  const stream = useRecorderStore((s) => s.recording?.preview);
  const state = useRecorderStore((s) => s.recording?.state);
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (video.current) video.current.srcObject = stream ?? null;
  }, [stream]);
  const recording = state === "recording" || state === "stopping";
  return (
    <div className="camera-clip-stage">
      {stream ? (
        <video
          ref={video}
          className="camera-clip-live"
          aria-label="Camera preview"
          muted
          autoPlay
          playsInline
        />
      ) : (
        <span className="camera-clip-waiting">
          {state === "starting" ? "Waiting for the camera…" : "Camera off"}
        </span>
      )}
      {recording && <RecordingBadge />}
      {stream && (
        <span className="camera-clip-level">
          <MicIcon />
          <RecordingLevel />
        </span>
      )}
    </div>
  );
}

// "0:23 of 3:00" beside a dot; the last thirty seconds are counted down
// in the accent colour. The start and the end are spoken through the
// announcer, so the ticking time is not a live region.
function RecordingBadge() {
  const live = useRecorderStore((s) => s.recording?.state === "recording");
  const limitMs = useRecorderStore((s) => s.recording?.limitMs ?? 0);
  // Whole seconds, so it renders once a second and not per sample.
  const seconds = useRecorderStore((s) =>
    Math.floor((s.recording?.elapsedMs ?? 0) / 1000),
  );
  const { elapsed, left, closing } = clipProgress(seconds * 1000, limitMs);
  return (
    <span className="camera-clip-badge">
      <span
        className={`recorder-dot ${live ? "live" : ""}`}
        aria-hidden="true"
      />
      <span role="timer" aria-label="Recorded">
        {clock(elapsed)}
      </span>
      {closing ? (
        <span className="camera-clip-closing">{clock(left)} left</span>
      ) : (
        <span>of {clock(limitMs / 1000)}</span>
      )}
    </span>
  );
}
