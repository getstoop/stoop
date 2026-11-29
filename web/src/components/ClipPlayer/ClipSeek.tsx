import type { CSSProperties, PointerEvent } from "react";
import {
  clipProgress,
  clipTimeWords,
  normaliseBars,
  playedBars,
  seekByKey,
  seekShare,
} from "../../core/clipPlayer";

// Where a clip is, and the control that moves it: its bars (one per byte
// of the waveform, 64 from core/clips reduceWaveform), the played ones
// in the accent colour, or a plain track for a clip with no bars. A
// press or a drag seeks to that point; to assistive tech it is a slider,
// in seconds.
export function ClipSeek({
  waveform,
  current,
  total,
  onSeek,
}: {
  waveform: Uint8Array;
  // Both in seconds; total is 0 while the length is unknown.
  current: number;
  total: number;
  onSeek: (seconds: number) => void;
}) {
  const progress = clipProgress(current, total);
  const bars = normaliseBars(waveform);
  const played = playedBars(progress, bars.length);

  const seekTo = (event: PointerEvent<HTMLDivElement>) => {
    // Nowhere to seek to until the length is known.
    if (total <= 0) return;
    const box = event.currentTarget.getBoundingClientRect();
    onSeek(seekShare(event.clientX, box.left, box.width) * total);
  };

  return (
    // Not a range input: it cannot draw the bars, and its thumb's travel
    // is not the track's width.
    <div
      className="clip-seek"
      role="slider"
      tabIndex={0}
      aria-label="Position in voice clip"
      aria-valuemin={0}
      aria-valuemax={Math.round(total)}
      aria-valuenow={Math.min(Math.floor(current), Math.round(total))}
      aria-valuetext={clipTimeWords(current, total)}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        seekTo(event);
      }}
      onPointerMove={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          seekTo(event);
        }
      }}
      onKeyDown={(event) => {
        // With a modifier it is the browser's shortcut (Alt+Left: back).
        if (event.altKey || event.ctrlKey || event.metaKey) return;
        const to = seekByKey(event.key, current, total);
        if (to === null) return;
        event.preventDefault();
        onSeek(to);
      }}
    >
      {bars.length > 0 ? (
        <span className="waveform-bars">
          {bars.map((level, bar) => (
            <span
              // biome-ignore lint/suspicious/noArrayIndexKey: the bars are fixed positions, never reordered
              key={bar}
              className={bar < played ? "played" : undefined}
              style={{ "--level": level } as CSSProperties}
            />
          ))}
        </span>
      ) : (
        <span className="clip-track">
          <span style={{ "--played": progress } as CSSProperties} />
        </span>
      )}
    </div>
  );
}
