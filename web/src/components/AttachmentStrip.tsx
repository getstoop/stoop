import { formatBytes } from "../api/files";
import type { ClipFields } from "../core/clips";
import { PendingClip } from "./Recorder/PendingClip";

// A file the composer is holding: uploading, ready (has a fileId), or
// failed. previewUrl is an object URL, revoked by the owner: an image's
// thumbnail, or a clip's recording for its player. A clip recorded in
// the composer carries its length and bars, and the file itself so a
// failed upload can be tried again.
export type PendingAttachment = {
  key: string;
  name: string;
  size: number;
  contentType: string;
  previewUrl?: string;
  fileId?: string;
  error?: string;
  clip?: ClipFields & { waveform: Uint8Array };
  file?: File;
};

export function AttachmentStrip({
  items,
  error,
  onRemove,
  onRetry,
}: {
  items: PendingAttachment[];
  error: string | null;
  onRemove: (key: string) => void;
  // Uploads a failed clip's file again.
  onRetry: (key: string) => void;
}) {
  if (items.length === 0 && !error) return null;
  return (
    <div className="attachment-strip">
      {items.map((p) =>
        p.clip?.kind === "voice" ? (
          <PendingClip
            key={p.key}
            item={p}
            onRemove={onRemove}
            onRetry={onRetry}
          />
        ) : (
          <div
            key={p.key}
            className={`pending ${p.error ? "failed" : p.fileId ? "ready" : "uploading"}`}
            title={p.error ?? `${p.name} · ${formatBytes(p.size)}`}
          >
            {p.previewUrl ? (
              <img src={p.previewUrl} alt="" className="pending-thumb" />
            ) : (
              <span className="pending-thumb pending-file" aria-hidden="true">
                📄
              </span>
            )}
            <span className="pending-name">{p.name}</span>
            <span className="pending-meta">
              {p.error
                ? p.error
                : p.fileId
                  ? formatBytes(p.size)
                  : "uploading…"}
            </span>
            <button
              type="button"
              className="icon-button pending-remove"
              onClick={() => onRemove(p.key)}
              aria-label={`Remove ${p.name}`}
              title="Remove"
            >
              ✕
            </button>
          </div>
        ),
      )}
      {error && (
        <p className="error attachment-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
