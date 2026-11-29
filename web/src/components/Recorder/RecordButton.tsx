import type { Ref } from "react";
import { canRecordVoice } from "../../api/recorder";
import { Tooltip } from "../Tooltip";
import { MicIcon } from "../VoiceIcons";

const LABEL = "Record a voice clip";

// The microphone in the composer's row of buttons: a press asks for the
// microphone and starts a voice clip. Not drawn where the browser cannot
// record. While it cannot start one (in a call, or a recording already
// running) it is dimmed and its tooltip says why; like Send it is never
// disabled, so it stays in the Tab order with its reason.
export function RecordButton({
  buttonRef,
  blocked,
  onRecord,
}: {
  // Where focus goes back to when a recording is discarded.
  buttonRef?: Ref<HTMLButtonElement>;
  // Why a recording cannot start now, or nothing.
  blocked?: string;
  onRecord: () => void;
}) {
  if (!canRecordVoice()) return null;
  return (
    <Tooltip text={blocked ?? LABEL} describes={!!blocked}>
      <button
        type="button"
        ref={buttonRef}
        className="icon-button composer-record"
        aria-label={LABEL}
        aria-disabled={blocked ? true : undefined}
        onClick={() => {
          if (!blocked) onRecord();
        }}
      >
        <MicIcon />
      </button>
    </Tooltip>
  );
}
