import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import {
  closeDeviceCheck,
  discardCheckRecording,
  startCheckRecording,
  stopCheckRecording,
} from "../../api/deviceCheck";
import {
  type CheckAction,
  type CheckButton,
  checkButtons,
  noiseSettling,
  recordingStatus,
} from "../../api/deviceCheckRules";
import { useNoiseRemovalStore } from "../../api/noiseRemoval";
import { useCameraPreview } from "../../hooks/useCameraPreview";
import { useDevices } from "../../hooks/useDevices";
import { useDeviceCheckStore } from "../../stores/deviceCheck";
import { InputLevel, type LevelReading } from "../InputLevel";
import { Modal } from "../Modal";
import { NoiseRemoval } from "../NoiseRemoval";
import { CheckCamera } from "./CheckCamera";
import { CheckDevices } from "./CheckDevices";
import { CheckPlayback } from "./CheckPlayback";

// How long a button ignores presses after it has changed what it does,
// as in the camera clip's dialog: longer than a double click, so its
// second press does not land on the next stage's action.
const SETTLE_MS = 500;

const PRESS: Record<CheckAction, () => void> = {
  close: closeDeviceCheck,
  record: () => void startCheckRecording(),
  stop: () => void stopCheckRecording(),
  discard: discardCheckRecording,
};

// "Check camera and microphone": the dialog the device menus open
// during a call (api/deviceCheck.ts runs it). From the top: the
// camera's picture, the call's two devices to pick from, the
// microphone's level, noise removal where it is offered, and a recorded
// test that is played back as the room would hear it. Drawn once, at
// the root; nothing of it exists while it is closed.
export function DeviceCheck() {
  const open = useDeviceCheckStore((s) => s.open);
  // Whatever takes the page away takes the test with it.
  useEffect(() => closeDeviceCheck, []);
  return open ? <CheckDialog /> : null;
}

// The open dialog. The main button is the same element throughout, so
// focus stays on it from Record a test to Stop to Done.
function CheckDialog() {
  const stage = useDeviceCheckStore((s) => s.stage);
  const error = useDeviceCheckStore((s) => s.error);
  const settling = useNoiseRemovalStore(noiseSettling);
  const camera = useCameraPreview(true);
  const microphones = useDevices("audioinput", true);
  const reading = useRecordingLevel();
  // What the level says of a microphone that will not open; the same
  // words are not said twice.
  const [levelError, setLevelError] = useState<string | null>(null);
  // What the buttons last said, and when that changed.
  const labels = useRef({ shown: "", at: Number.NEGATIVE_INFINITY });
  const { main, other } = checkButtons(stage, settling);
  const shown = `${main.label}/${other.label}`;
  if (labels.current.shown !== shown) {
    // The first labels are met by a press made after they were drawn.
    const at = labels.current.shown
      ? performance.now()
      : Number.NEGATIVE_INFINITY;
    labels.current = { shown, at };
  }
  const press = (button: CheckButton) => () => {
    if (button.waiting) return;
    if (performance.now() - labels.current.at < SETTLE_MS) return;
    PRESS[button.action]();
  };
  // Escape closes the dialog (the modal frame hears it on the window)
  // and is marked spent on its way there, so that a panel behind the
  // dialog does not close with it.
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") event.preventDefault();
  };
  const testing = stage !== "ready" && stage !== "review";
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: marks a key for the panel outside; the controls are the dialog's own
    <div onKeyDown={onKeyDown}>
      <Modal
        title="Check camera and microphone"
        onClose={closeDeviceCheck}
        footer={
          <>
            <button
              type="button"
              className="chip device-check-button"
              aria-disabled={other.waiting || undefined}
              onClick={press(other)}
            >
              {other.label}
            </button>
            <button
              type="button"
              className="primary device-check-button"
              data-first-focus
              aria-disabled={main.waiting || undefined}
              onClick={press(main)}
            >
              {main.label}
            </button>
          </>
        }
      >
        <div className="device-check">
          <CheckCamera
            track={camera.track}
            stream={camera.stream}
            error={camera.error}
          />
          <CheckDevices
            cameras={camera.devices}
            camera={camera.current}
            microphones={microphones.devices}
            microphone={microphones.current}
            disabled={testing}
          />
          {microphones.current && (
            <InputLevel
              deviceId={microphones.current.deviceId}
              hint={false}
              reading={reading}
              onError={setLevelError}
            />
          )}
          {error && error !== levelError && (
            <p className="error device-check-error" role="alert">
              {error}
            </p>
          )}
          {/* The choice holds still while a test is being made of it. */}
          <fieldset className="device-check-noise" disabled={testing}>
            <NoiseRemoval />
          </fieldset>
          {stage === "review" && <CheckPlayback />}
          <p className="hint">Only you can see and hear this.</p>
        </div>
      </Modal>
    </div>
  );
}

// While a test records, what the level shows: the test's own reading of
// what it is sending, with a dot and the time so far in the word's place.
function useRecordingLevel(): LevelReading | null {
  const level = useDeviceCheckStore((s) => s.level);
  // Whole seconds, so the time is redrawn once a second.
  const seconds = useDeviceCheckStore((s) => Math.floor(s.elapsedMs / 1000));
  if (level === null) return null;
  return {
    level,
    status: (
      <span className="input-level-status device-check-recording">
        <span className="device-check-dot" aria-hidden="true" />
        {recordingStatus(seconds * 1000)}
      </span>
    ),
  };
}
