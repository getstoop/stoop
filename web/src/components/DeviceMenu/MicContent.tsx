import { useDevices } from "../../hooks/useDevices";
import { useVoiceStore } from "../../stores/voice";
import { DeviceOptions } from "../DeviceOptions";
import { InputLevel } from "./InputLevel";
import { NoiseRemoval } from "./NoiseRemoval";

// The microphone menu's body: the microphones, the input level of the
// one chosen, then the noise removal switch where it is offered. Until
// the room is up there is nothing to switch.
export function MicContent() {
  const connected = useVoiceStore((s) => s.connection?.status === "connected");
  const { devices, current, listed } = useDevices("audioinput", connected);
  if (!connected)
    return <p className="muted small device-menu-note">Not connected.</p>;
  return (
    <>
      {listed && devices.length === 0 ? (
        <p className="muted small device-menu-note">No microphone found.</p>
      ) : (
        <DeviceOptions kind="audioinput" devices={devices} current={current} />
      )}
      {current && <InputLevel deviceId={current.deviceId} />}
      <NoiseRemoval />
    </>
  );
}
