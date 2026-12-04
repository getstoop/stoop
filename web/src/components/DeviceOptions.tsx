import { deviceName, deviceNote } from "../api/deviceLabel";
import {
  type DeviceKind,
  switchCamera,
  switchMicrophone,
  switchSpeaker,
} from "../api/voice";
import { CheckIcon } from "./Icons";
import { CameraIcon, MicIcon, SpeakerIcon } from "./VoiceIcons";

const KIND: Record<
  DeviceKind,
  {
    name: string;
    glyph: React.ReactNode;
    pick: (id: string) => Promise<unknown>;
  }
> = {
  audioinput: {
    name: "Microphone",
    glyph: <MicIcon />,
    pick: switchMicrophone,
  },
  audiooutput: { name: "Speaker", glyph: <SpeakerIcon />, pick: switchSpeaker },
  videoinput: { name: "Camera", glyph: <CameraIcon />, pick: switchCamera },
};

// The devices of a kind as rows to pick from: the stage bar's microphone
// and camera menus (DeviceMenu) and the volume panel's outputs
// (VoiceVolume). Each row is the kind's glyph, the device's name, a note
// under it where the label says what the device is (api/deviceLabel.ts),
// and a check on the one in use. A pick switches through the same calls
// as the sidebar's rows and leaves the menu open, so the level meter or
// the preview above can show the new device working.
export function DeviceOptions({
  kind,
  devices,
  current,
}: {
  kind: DeviceKind;
  devices: MediaDeviceInfo[];
  current?: MediaDeviceInfo;
}) {
  const { name, glyph, pick } = KIND[kind];
  return (
    <div className="device-options">
      {devices.map((device) => {
        const on = device === current;
        const note = deviceNote(device.label, kind);
        return (
          <button
            key={device.deviceId}
            type="button"
            className={`option device-option ${on ? "on" : ""}`}
            aria-pressed={on}
            onClick={() => {
              if (!on) pick(device.deviceId).catch(() => {});
            }}
          >
            <span className="device-option-glyph" aria-hidden="true">
              {glyph}
            </span>
            <span className="device-option-text">
              <span className="device-option-name">
                {device.label ? deviceName(device.label) : name}
              </span>
              {note && <span className="device-option-note">{note}</span>}
            </span>
            <span className="device-option-check" aria-hidden="true">
              {on && <CheckIcon />}
            </span>
          </button>
        );
      })}
    </div>
  );
}
