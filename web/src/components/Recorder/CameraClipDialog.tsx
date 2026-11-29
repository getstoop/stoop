import { type KeyboardEvent, useRef } from "react";
import {
  addReviewedClip,
  discardRecording,
  reopenCamera,
  startCameraRecording,
  stopRecording,
} from "../../api/recording";
import { type Recording, useRecorderStore } from "../../stores/recorder";
import { Modal } from "../Modal";
import { CameraDevices } from "./CameraDevices";
import { CameraPreview } from "./CameraPreview";
import { CameraReview } from "./CameraReview";

type Action = { label: string; press: () => void; waiting?: boolean };

// How long a button ignores presses after it has changed what it does:
// longer than a double click, so its second press does not land on the
// next stage's action.
const SETTLE_MS = 500;

// The dialog's two buttons at each stage. The main one is the same
// element throughout, so focus stays on it from Start to Stop to Add.
function actions(
  state: Recording["state"],
  open: boolean,
): { main: Action; other: Action } {
  switch (state) {
    case "review":
      return {
        main: { label: "Add to message", press: addReviewedClip },
        other: { label: "Record again", press: reopenCamera },
      };
    case "recording":
    case "stopping":
      return {
        main: {
          label: "Stop",
          press: stopRecording,
          waiting: state === "stopping",
        },
        other: { label: "Discard", press: discardRecording },
      };
    default:
      return {
        // With no camera open there is nothing to start: the press asks
        // for the devices again.
        main:
          state === "preview" && !open
            ? { label: "Try again", press: reopenCamera }
            : {
                label: "Start recording",
                press: startCameraRecording,
                waiting: state === "starting",
              },
        other: { label: "Cancel", press: discardRecording },
      };
  }
}

// A camera clip being made (api/recording.ts): the camera's picture and
// the two device pickers, then the recording with its time, then the
// finished clip to look at and add to the message or record again.
// Closing it at any stage discards what there is and lets the camera and
// the microphone go. A button that has just changed its meaning ignores
// presses for a moment (SETTLE_MS). Drawn by the composer the clip is for; the stages
// are spoken through the announcer.
export function CameraClipDialog() {
  const state = useRecorderStore((s) => s.recording?.state);
  const open = useRecorderStore((s) => !!s.recording?.preview);
  const error = useRecorderStore((s) => s.recording?.error);
  const clip = useRecorderStore((s) => s.recording?.clip);
  // What the buttons last said, and when that changed.
  const labels = useRef({ shown: "", at: Number.NEGATIVE_INFINITY });
  if (!state) return null;
  const { main, other } = actions(state, open);
  const shown = `${main.label}/${other.label}`;
  if (labels.current.shown !== shown) {
    // The first labels are met by a press made after they were drawn.
    const at = labels.current.shown
      ? performance.now()
      : Number.NEGATIVE_INFINITY;
    labels.current = { shown, at };
  }
  const press = (action: Action) => () => {
    if (action.waiting) return;
    if (performance.now() - labels.current.at < SETTLE_MS) return;
    action.press();
  };
  // Escape closes the dialog (the modal frame hears it on the window)
  // and is marked spent on its way there, so that a thread's panel, when
  // the dialog was opened from one, does not close with it.
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") event.preventDefault();
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: marks a key for the panel outside; the controls are the dialog's own
    <div onKeyDown={onKeyDown}>
      <Modal
        title="Camera clip"
        onClose={discardRecording}
        footer={
          <>
            <button type="button" className="chip" onClick={press(other)}>
              {other.label}
            </button>
            <button
              type="button"
              className="primary camera-clip-main"
              data-first-focus
              aria-disabled={main.waiting || undefined}
              onClick={press(main)}
            >
              {main.label}
            </button>
          </>
        }
      >
        <div className="camera-clip">
          {state === "review" && clip ? (
            <CameraReview file={clip.file} durationMs={clip.durationMs} />
          ) : (
            <CameraPreview />
          )}
          {error && (
            <p className="error camera-clip-error" role="alert">
              {error}
            </p>
          )}
          {state !== "review" && <CameraDevices />}
          <p className="hint">
            Nothing is sent until you press Send in the message.
          </p>
        </div>
      </Modal>
    </div>
  );
}
