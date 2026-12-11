import { useDevices } from "../../hooks/useDevices";
import { useVoiceStore } from "../../stores/voice";
import { DeviceOptions } from "../DeviceOptions";
import { InputLevel } from "../InputLevel";
import { NoiseRemoval } from "../NoiseRemoval";
import { CheckLink } from "./CheckLink";

// The microphone menu's body: the microphones, the input level of the
// one chosen, the noise removal switch where it is offered, then the
// link to the camera and microphone check. Until the room is up there
// is nothing to switch.
export function MicContent({ onCheck }: { onCheck: () => void }) {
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
      <CheckLink onCheck={onCheck} />
    </>
  );
}
