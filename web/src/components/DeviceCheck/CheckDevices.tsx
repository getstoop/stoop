import { switchCamera, switchMicrophone } from "../../api/voice";
import { Field } from "../Field";
import { Select } from "../Select";

const PICK = {
  Camera: switchCamera,
  Microphone: switchMicrophone,
} as const;

// The camera and microphone check's two pickers, side by side as in the
// camera clip's dialog. They are the call's devices: a pick here
// switches the call exactly as a pick in the device menus does. While a
// test is being recorded they are disabled, since a test does not
// change devices midway.
export function CheckDevices({
  cameras,
  camera,
  microphones,
  microphone,
  disabled,
}: {
  cameras: MediaDeviceInfo[];
  camera?: MediaDeviceInfo;
  microphones: MediaDeviceInfo[];
  microphone?: MediaDeviceInfo;
  disabled: boolean;
}) {
  return (
    <div className="device-check-devices">
      <DevicePick
        what="Camera"
        devices={cameras}
        current={camera}
        disabled={disabled}
      />
      <DevicePick
        what="Microphone"
        devices={microphones}
        current={microphone}
        disabled={disabled}
      />
    </div>
  );
}

function DevicePick({
  what,
  devices,
  current,
  disabled,
}: {
  what: "Camera" | "Microphone";
  devices: MediaDeviceInfo[];
  current?: MediaDeviceInfo;
  disabled: boolean;
}) {
  return (
    <Field label={what}>
      <Select
        value={current?.deviceId ?? ""}
        disabled={disabled || devices.length === 0}
        onChange={(event) => {
          PICK[what](event.target.value).catch(() => {});
        }}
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
