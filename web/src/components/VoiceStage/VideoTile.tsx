import { useEffect, useRef } from "react";
import type { VideoTrackRef } from "../../stores/voice";
import { TileName } from "./TileName";

// A camera or a screen on the stage, attached from the track registry;
// clicking pins it to the spotlight, or unpins the one there.
export function VideoTile({
  t,
  name,
  muted,
  speaking,
  onClick,
  large = false,
}: {
  t: VideoTrackRef;
  name: string;
  muted: boolean;
  speaking: boolean;
  onClick: () => void;
  large?: boolean;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    t.track.attach(el);
    return () => {
      t.track.detach(el);
    };
  }, [t.track]);
  const mirror = t.local && t.source === "camera";
  return (
    <button
      type="button"
      className={`stage-tile video ${large ? "large" : ""} ${speaking ? "speaking" : ""} ${mirror ? "mirror" : ""}`}
      onClick={onClick}
      title={large ? "Unpin" : "Pin to the spotlight"}
    >
      <video ref={ref} autoPlay playsInline muted />
      <TileName name={name} muted={muted} />
    </button>
  );
}
