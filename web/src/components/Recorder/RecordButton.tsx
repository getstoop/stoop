import type { ReactNode, Ref } from "react";
import { canRecordCamera } from "../../api/cameraRecorder";
import { canRecordVoice } from "../../api/recorder";
import type { RecordableKind } from "../../api/recording";
import { Tooltip } from "../Tooltip";
import { CameraIcon, MicIcon } from "../VoiceIcons";

const BUTTONS: Record<
  RecordableKind,
  { label: string; icon: ReactNode; can: () => boolean }
> = {
  voice: {
    label: "Record a voice clip",
    icon: <MicIcon />,
    can: canRecordVoice,
  },
  camera: {
    label: "Record a camera clip",
    icon: <CameraIcon />,
    can: canRecordCamera,
  },
};

// A clip's button in the composer's row: the microphone, whose press
// asks for the microphone and starts a voice clip, or the camera, whose
// press opens the camera clip's dialog. Not drawn where the browser
// cannot record that kind. While it cannot start one (in a call, or a
// recording already running) it is dimmed and its tooltip says why; like
// Send it is never disabled, so it stays in the Tab order with its
// reason.
export function RecordButton({
  kind,
  buttonRef,
  blocked,
  onRecord,
}: {
  kind: RecordableKind;
  // Where focus goes back to when a recording is discarded.
  buttonRef?: Ref<HTMLButtonElement>;
  // Why a recording cannot start now, or nothing.
  blocked?: string;
  onRecord: () => void;
}) {
  const { label, icon, can } = BUTTONS[kind];
  if (!can()) return null;
  return (
    <Tooltip text={blocked ?? label} describes={!!blocked}>
      <button
        type="button"
        ref={buttonRef}
        className="icon-button composer-record"
        aria-label={label}
        aria-disabled={blocked ? true : undefined}
        onClick={() => {
          if (!blocked) onRecord();
        }}
      >
        {icon}
      </button>
    </Tooltip>
  );
}
