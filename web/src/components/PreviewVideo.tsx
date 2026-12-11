import type { Track } from "livekit-client";
import { useEffect, useRef } from "react";

// Your own camera's picture where it is only looked at (the camera
// menu, the camera and microphone check), as hooks/useCameraPreview
// hands it over: the call's own track attached, or a capture opened for
// the look. Whoever shows it sizes and mirrors it.
export function PreviewVideo({
  track,
  stream,
  className,
  label,
}: {
  track: Track | null;
  stream: MediaStream | null;
  className?: string;
  // The picture's accessible name, where it has one.
  label?: string;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (track) {
      track.attach(el);
      return () => {
        track.detach(el);
      };
    }
    el.srcObject = stream;
    return () => {
      el.srcObject = null;
    };
  }, [track, stream]);
  return (
    <video
      ref={ref}
      className={className}
      aria-label={label}
      autoPlay
      playsInline
      muted
    />
  );
}
