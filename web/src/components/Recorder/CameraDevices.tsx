import { pickCameraDevice } from "../../api/recording";
import { useInputDevices } from "../../hooks/useInputDevices";
import { useRecorderStore } from "../../stores/recorder";
import { Field } from "../Field";
import { Select } from "../Select";

// The camera clip dialog's two pickers. A pick changes the picture or
// the sound at once and is remembered; while it records they are
// disabled, since a camera clip does not change devices midway. The
// lists wait for the browser to be done asking, so that listing them
// does not ask a second time, and are read again once a device is open:
// only then does the browser give their names.
export function CameraDevices() {
  const state = useRecorderStore((s) => s.recording?.state);
  const stream = useRecorderStore((s) => s.recording?.preview);
  const cameraId = useRecorderStore((s) => s.recording?.cameraId);
  const microphoneId = useRecorderStore((s) => s.recording?.deviceId);
  const asked = state !== undefined && state !== "starting";
  const cameras = useInputDevices("videoinput", asked, stream);
  const microphones = useInputDevices("audioinput", asked, stream);
  return (
    <div className="camera-clip-devices">
      <DevicePick
        what="Camera"
        devices={cameras}
        inUse={cameraId}
        disabled={state !== "preview"}
      />
      <DevicePick
        what="Microphone"
        devices={microphones}
        inUse={microphoneId}
        disabled={state !== "preview"}
      />
    </div>
  );
}

function DevicePick({
  what,
  devices,
  inUse,
  disabled,
}: {
  what: "Camera" | "Microphone";
  devices: MediaDeviceInfo[];
  inUse?: string;
  disabled: boolean;
}) {
  // The browser's default device goes by its own id, so the one in use
  // may match nothing listed: the first is then the one shown.
  const shown =
    devices.find((device) => device.deviceId === inUse) ?? devices[0];
  return (
    <Field label={what}>
      <Select
        value={shown?.deviceId ?? ""}
        disabled={disabled || devices.length === 0}
        onChange={(event) => pickCameraDevice(what, event.target.value)}
      >
        {devices.length === 0 && (
          <option value="">Default {what.toLowerCase()}</option>
        )}
        {devices.map((device, index) => (
          <option key={device.deviceId} value={device.deviceId}>
            {device.label || `${what} ${index + 1}`}
          </option>
        ))}
      </Select>
    </Field>
  );
}
