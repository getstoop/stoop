import { formatBytes } from "../api/files";
import type { ClipFields } from "../core/clips";
import { PendingClip } from "./Recorder/PendingClip";
import { UploadProgress, uploadPercent } from "./UploadProgress";

// A file the composer is holding: uploading, ready (has a fileId), or
// failed. previewUrl is an object URL, revoked by the owner: an image's
// thumbnail, or a clip's recording for its player. A clip recorded in
// the composer carries its kind, its length and a voice clip's bars.
// The file itself is held so a failed upload can be tried again. A file
// sent in parts says how far it is (progress, 0 to 1), whether it is
// waiting on a dropped connection, and the server's id for the upload,
// which a retry carries on with.
export type PendingAttachment = {
  key: string;
  name: string;
  size: number;
  contentType: string;
  previewUrl?: string;
  fileId?: string;
  error?: string;
  clip?: ClipFields;
  file?: File;
  progress?: number;
  reconnecting?: boolean;
  uploadId?: string;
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
  // Uploads a failed item's file again.
  onRetry: (key: string) => void;
}) {
  if (items.length === 0 && !error) return null;
  return (
    <div className="attachment-strip">
      {items.map((p) =>
        p.clip ? (
          <PendingClip
            key={p.key}
            item={p}
            onRemove={onRemove}
            onRetry={onRetry}
          />
        ) : (
          <PendingFile
            key={p.key}
            item={p}
            onRemove={onRemove}
            onRetry={onRetry}
          />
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

// A picked file's chip. One sent in parts shows how far it is: a
// percentage where its size will be, and a bar along its bottom edge.
function PendingFile({
  item,
  onRemove,
  onRetry,
}: {
  item: PendingAttachment;
  onRemove: (key: string) => void;
  onRetry: (key: string) => void;
}) {
  const status = item.error ? "failed" : item.fileId ? "ready" : "uploading";
  const measured = status === "uploading" && item.progress !== undefined;
  let meta = "uploading…";
  if (item.error) meta = item.error;
  else if (item.fileId) meta = formatBytes(item.size);
  else if (measured)
    meta = item.reconnecting
      ? "reconnecting…"
      : `${uploadPercent(item.progress)}%`;
  return (
    <div
      className={`pending ${status} ${measured ? "measured" : ""} ${item.reconnecting ? "reconnecting" : ""}`}
      title={item.error ?? `${item.name} · ${formatBytes(item.size)}`}
    >
      {item.previewUrl ? (
        <img src={item.previewUrl} alt="" className="pending-thumb" />
      ) : (
        <span className="pending-thumb pending-file" aria-hidden="true">
          📄
        </span>
      )}
      <span className="pending-name">{item.name}</span>
      <span className="pending-meta">{meta}</span>
      {item.error && item.file && (
        <button
          type="button"
          className="chip pending-retry"
          onClick={() => onRetry(item.key)}
          aria-label={`Retry ${item.name}`}
        >
          Retry
        </button>
      )}
      <button
        type="button"
        className="icon-button pending-remove"
        onClick={() => onRemove(item.key)}
        aria-label={`Remove ${item.name}`}
        title="Remove"
      >
        ✕
      </button>
      {measured && <UploadProgress name={item.name} progress={item.progress} />}
    </div>
  );
}
