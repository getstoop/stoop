import { deviceName } from "../../api/deviceLabel";
import { useCameraPreview } from "../../hooks/useCameraPreview";
import { useVoiceStore } from "../../stores/voice";
import { DeviceOptions } from "../DeviceOptions";
import { PreviewVideo } from "../PreviewVideo";
import { CheckLink } from "./CheckLink";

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
