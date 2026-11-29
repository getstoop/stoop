import type { CSSProperties } from "react";
import { LEVEL_BARS, useRecorderStore } from "../../stores/recorder";

const NO_LEVELS: number[] = [];
const SLOTS = Array.from({ length: LEVEL_BARS }, (_, slot) => slot);

// The live level in the recording strip: the last few seconds of
// loudness as bars, the newest at the right, so talking draws a moving
// trace. Decoration: the strip's words say that it is recording.
export function RecordingLevel() {
  const levels = useRecorderStore((s) => s.recording?.levels ?? NO_LEVELS);
  // Right-aligned: the slots before the first level are flat.
  const empty = LEVEL_BARS - levels.length;
  return (
    <span className="recorder-level" aria-hidden="true">
      {SLOTS.map((slot) => (
        <span
          key={slot}
          style={
            {
              "--level": slot < empty ? 0 : levels[slot - empty],
            } as CSSProperties
          }
        />
      ))}
    </span>
  );
}
