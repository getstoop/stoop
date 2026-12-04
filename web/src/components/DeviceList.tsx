import { canChooseOutput } from "../api/voice";
import { useVoiceStore } from "../stores/voice";
import { DevicePicker } from "./DevicePicker";

// The device rows of a call, as one group: microphone, speaker, camera.
// The sidebar's VoiceBar shows them, and so does the stage bar's devices
// popover (VoiceDevices), which in full screen is the only way to them;
// one list, so the two cannot drift. The speaker row is left out where
// the browser cannot choose an output (canChooseOutput) rather than
// shown as a choice that would fail.
export function DeviceList() {
  const connected = useVoiceStore((s) => s.connection?.status === "connected");
  const cameraOn = useVoiceStore((s) => s.cameraOn);
  return (
    <div className="voice-devices">
      <DevicePicker kind="audioinput" enabled={connected} />
      {canChooseOutput() && (
        <DevicePicker kind="audiooutput" enabled={connected} />
      )}
      {/* Front / back on a phone, webcams on a desktop. The row is
          always there and reads "Camera off" until the camera is on,
          which is when its permission and labels exist. */}
      <DevicePicker kind="videoinput" enabled={cameraOn} />
    </div>
  );
}
