import { type KeyboardEvent, useEffect, useRef } from "react";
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
} from "../../api/deviceCheckRules";
import { useNoiseRemovalStore } from "../../api/noiseRemoval";
import { useDevices } from "../../hooks/useDevices";
import { useDeviceCheckStore } from "../../stores/deviceCheck";
import { NoiseRemoval } from "../DeviceMenu/NoiseRemoval";
import { useCameraPreview } from "../DeviceMenu/useCameraPreview";
import { Modal } from "../Modal";
import { CheckCamera } from "./CheckCamera";
import { CheckDevices } from "./CheckDevices";
import { CheckLevel } from "./CheckLevel";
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
  const preparing = useNoiseRemovalStore((s) => s.phase === "loading");
  const camera = useCameraPreview(true);
  const microphones = useDevices("audioinput", true);
  // What the buttons last said, and when that changed.
  const labels = useRef({ shown: "", at: Number.NEGATIVE_INFINITY });
  const { main, other } = checkButtons(stage, preparing);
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
            <CheckLevel deviceId={microphones.current.deviceId} />
          )}
          {error && (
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
