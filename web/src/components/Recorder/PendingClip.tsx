import { clipLength, clipName } from "../../core/clips";
import type { PendingAttachment } from "../AttachmentStrip";
import { ClipPlayer } from "../ClipPlayer";
import { PlayIcon } from "../Icons";
import { UploadProgress } from "../UploadProgress";

const NO_BARS = new Uint8Array(0);

// A recorded clip the composer is holding, in place of the file chip,
// with remove. A voice clip is the clip player, playing from the
// recording still in memory (previewUrl), so it can be heard before it
// is sent and while it uploads. A camera clip is a still of its first
// frame with a play mark, its name and its length; it was looked at in
// its dialog. A clip big enough to upload in parts shows the bar a file
// does. A clip whose upload failed says why and offers to try again
// with the same file.
export function PendingClip({
  item,
  onRemove,
  onRetry,
}: {
  item: PendingAttachment;
  onRemove: (key: string) => void;
  onRetry: (key: string) => void;
}) {
  const clip = item.clip;
  if (!clip) return null;
  const status = item.error ? "failed" : item.fileId ? "ready" : "uploading";
  const name = clipName(clip.kind);
  const measured = status === "uploading" && item.progress !== undefined;
  return (
    <div
      className={`pending pending-clip ${clip.kind === "voice" ? "" : "pictured"} ${status} ${measured ? "measured" : ""} ${item.reconnecting ? "reconnecting" : ""}`}
      title={item.error ? undefined : item.name}
    >
      {clip.kind === "voice" ? (
        <ClipPlayer
          src={item.previewUrl}
          durationMs={clip.durationMs}
          waveform={clip.waveform ?? NO_BARS}
        />
      ) : (
        <>
          <span className="pending-clip-still">
            <video
              src={item.previewUrl}
              preload="metadata"
              muted
              playsInline
              tabIndex={-1}
            />
            <span className="pending-clip-play" aria-hidden="true">
              <PlayIcon />
            </span>
          </span>
          <span className="pending-name">{name}</span>
          <span className="pending-meta">
            {measured && item.reconnecting
              ? "reconnecting…"
              : clipLength(clip.durationMs)}
          </span>
        </>
      )}
      {status === "uploading" && (
        <span className="visually-hidden">
          {item.reconnecting ? "Reconnecting" : "Uploading"}
        </span>
      )}
      {measured && <UploadProgress name={name} progress={item.progress} />}
      <button
        type="button"
        className="icon-button pending-remove"
        onClick={() => onRemove(item.key)}
        aria-label={`Remove ${name.toLowerCase()}`}
        title="Remove"
      >
        ✕
      </button>
      {item.error && (
        <span className="pending-clip-failure">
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
        </span>
      )}
    </div>
  );
}
