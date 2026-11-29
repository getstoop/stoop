import type { CSSProperties } from "react";

// A voice clip's loudness as bars, one per byte of its waveform (64, from
// core/clips reduceWaveform). Decoration: whatever draws it says the
// clip's length in words.
export function WaveformBars({ waveform }: { waveform: Uint8Array }) {
  return (
    <span className="waveform-bars" aria-hidden="true">
      {Array.from(waveform, (level, bar) => (
        <span
          // biome-ignore lint/suspicious/noArrayIndexKey: the bars are fixed positions, never reordered
          key={bar}
          style={{ "--level": level / 255 } as CSSProperties}
        />
      ))}
    </span>
  );
}
