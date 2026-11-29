import { useRef, useState } from "react";
import { clipLength } from "../../core/clips";
import type { PendingAttachment } from "../AttachmentStrip";
import { PauseIcon, PlayIcon } from "../Icons";
import { WaveformBars } from "./WaveformBars";

// A recorded voice clip the composer is holding, in place of the file
// chip: play or pause, its bars, its length, and remove. It plays from
// the recording still in memory (previewUrl), so it can be heard before
// it is sent and while it uploads. A clip whose upload failed says why
// and offers to try again with the same file. The full player, for a
// sent clip, is the timeline's.
export function PendingClip({
  item,
  onRemove,
  onRetry,
}: {
  item: PendingAttachment;
  onRemove: (key: string) => void;
  onRetry: (key: string) => void;
}) {
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const clip = item.clip;
  if (!clip) return null;
  const length = clipLength(clip.durationMs);
  const status = item.error ? "failed" : item.fileId ? "ready" : "uploading";
  const toggle = () => {
    const player = audio.current;
    if (!player) return;
    if (player.paused) player.play().catch(() => setPlaying(false));
    else player.pause();
  };
  return (
    <div
      className={`pending pending-clip ${status}`}
      title={item.error ? undefined : item.name}
    >
      <button
        type="button"
        className="icon-button pending-clip-play"
        onClick={toggle}
        aria-label={playing ? "Pause voice clip" : "Play voice clip"}
      >
        {playing ? <PauseIcon /> : <PlayIcon />}
      </button>
      {/* biome-ignore lint/a11y/useMediaCaption: the sender's own recording, played back before sending */}
      <audio
        ref={audio}
        src={item.previewUrl}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
      />
      <WaveformBars waveform={clip.waveform} />
      <span className="pending-meta">
        <span className="visually-hidden">Voice clip, </span>
        {length}
        {status === "uploading" && (
          <span className="visually-hidden">, uploading</span>
        )}
      </span>
      {item.error && (
        <>
          <span className="pending-clip-error" role="alert">
            {item.error}
          </span>
          {item.file && (
            <button
              type="button"
              className="link"
              onClick={() => onRetry(item.key)}
            >
              Try again
            </button>
          )}
        </>
      )}
      <button
        type="button"
        className="icon-button pending-remove"
        onClick={() => onRemove(item.key)}
        aria-label="Remove voice clip"
        title="Remove"
      >
        ✕
      </button>
    </div>
  );
}
