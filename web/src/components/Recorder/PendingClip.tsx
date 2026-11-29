import type { PendingAttachment } from "../AttachmentStrip";
import { ClipPlayer } from "../ClipPlayer";

// A recorded voice clip the composer is holding, in place of the file
// chip: the clip player, and remove. It plays from the recording still
// in memory (previewUrl), so it can be heard before it is sent and while
// it uploads. A clip whose upload failed says why and offers to try
// again with the same file.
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
  return (
    <div
      className={`pending pending-clip ${status}`}
      title={item.error ? undefined : item.name}
    >
      <ClipPlayer
        src={item.previewUrl}
        durationMs={clip.durationMs}
        waveform={clip.waveform}
      />
      {status === "uploading" && (
        <span className="visually-hidden">Uploading</span>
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
