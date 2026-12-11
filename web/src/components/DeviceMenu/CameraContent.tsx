import type { Track } from "livekit-client";
import { useEffect, useRef } from "react";
import { deviceName } from "../../api/deviceLabel";
import { useVoiceStore } from "../../stores/voice";
import { DeviceOptions } from "../DeviceOptions";
import { CheckLink } from "./CheckLink";
import { useCameraPreview } from "./useCameraPreview";

// The camera menu's body: a private preview of the chosen camera, shown
// even while the call's camera is off (useCameraPreview), over the
// cameras to choose from. A camera that will not open says why in the
// preview's place, and the link to the camera and microphone check ends
// the menu. Until the room is up there is nothing to switch.
export function CameraContent({ onCheck }: { onCheck: () => void }) {
  const connected = useVoiceStore((s) => s.connection?.status === "connected");
  const { devices, current, track, stream, error } =
    useCameraPreview(connected);
  if (!connected)
    return <p className="muted small device-menu-note">Not connected.</p>;
  return (
    <>
      <div className="camera-preview">
        {track || stream ? (
          <PreviewVideo track={track} stream={stream} />
        ) : (
          <span className="camera-preview-message">
            {error ?? "Starting the camera…"}
          </span>
        )}
        <span className="camera-preview-badge">
          Preview · only you see this
        </span>
        {current?.label && (
          <span className="camera-preview-name">
            {deviceName(current.label)}
          </span>
        )}
      </div>
      <DeviceOptions kind="videoinput" devices={devices} current={current} />
      <CheckLink onCheck={onCheck} />
    </>
  );
}

// The picture, mirrored as your own tile is: the call's own track
// attached, or the menu's capture.
function PreviewVideo({
  track,
  stream,
}: {
  track: Track | null;
  stream: MediaStream | null;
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
  return <video ref={ref} autoPlay playsInline muted />;
}
