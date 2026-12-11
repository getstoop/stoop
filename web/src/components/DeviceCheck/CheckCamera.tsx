import type { Track } from "livekit-client";
import { PreviewVideo } from "../PreviewVideo";

// The camera's picture in the camera and microphone check: a 16:9
// frame, dark whatever the theme, mirrored as your own tile is. What it
// shows is the camera menu's preview (hooks/useCameraPreview): the track
// the call publishes while the call's camera is on, and otherwise a
// capture opened for the look alone. A camera that will not open says
// why in the picture's place, in the menu's words.
export function CheckCamera({
  track,
  stream,
  error,
}: {
  track: Track | null;
  stream: MediaStream | null;
  error: string | null;
}) {
  return (
    <div className="device-check-camera">
      {track || stream ? (
        <PreviewVideo track={track} stream={stream} label="Camera preview" />
      ) : (
        <span className="device-check-camera-message">
          {error ?? "Starting the camera…"}
        </span>
      )}
      <span className="device-check-camera-badge">Your camera</span>
    </div>
  );
}
