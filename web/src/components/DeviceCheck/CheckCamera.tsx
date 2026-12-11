import type { Track } from "livekit-client";
import { useEffect, useRef } from "react";

// The camera's picture in the camera and microphone check, in the
// camera clip dialog's frame and mirrored as it is there. What it shows
// is the camera menu's preview (DeviceMenu/useCameraPreview): the track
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
  const video = useRef<HTMLVideoElement>(null);
  const live = !!track || !!stream;
  // biome-ignore lint/correctness/useExhaustiveDependencies: live is the element arriving, which is when there is something to attach to
  useEffect(() => {
    const element = video.current;
    if (!element) return;
    if (track) {
      track.attach(element);
      return () => {
        track.detach(element);
      };
    }
    element.srcObject = stream;
    return () => {
      element.srcObject = null;
    };
  }, [track, stream, live]);
  return (
    <div className="camera-clip-stage">
      {live ? (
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
          {error ?? "Starting the camera…"}
        </span>
      )}
      <span className="camera-clip-badge">Your camera</span>
    </div>
  );
}
