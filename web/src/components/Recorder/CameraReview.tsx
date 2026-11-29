import { useEffect, useState } from "react";
import { clipLength, clipName } from "../../core/clips";

// The finished camera clip in its dialog, in the frame the camera's
// picture had: the browser's own player on the recording still in
// memory, and its length under it.
export function CameraReview({
  file,
  durationMs,
}: {
  file: File;
  durationMs: number;
}) {
  const [src, setSrc] = useState<string>();
  useEffect(() => {
    const url = URL.createObjectURL(file);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return (
    <>
      <div className="camera-clip-stage">
        <video
          className="camera-clip-recorded"
          aria-label="Recorded camera clip"
          src={src}
          controls
          playsInline
        >
          <track kind="captions" />
        </video>
      </div>
      <p className="camera-clip-length">
        {clipName("camera")}, {clipLength(durationMs)}
      </p>
    </>
  );
}
