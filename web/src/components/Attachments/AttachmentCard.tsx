import { fileUrl, formatBytes } from "../../api/files";
import { clipLabel } from "../../core/clips";
import type { Attachment } from "../../gen/stoop/chat/v1/message_pb";
import { FileIcon } from "../Icons";

// The download card: what any file gets when it can't be shown inline.
// A clip only lands here when this browser cannot play it, so it is
// named by its kind and length and says so.
export function AttachmentCard({ attachment: a }: { attachment: Attachment }) {
  const clip = clipLabel(a.clip, a.durationMs);
  return (
    <a
      className="attachment-card"
      href={fileUrl(a.fileId)}
      download={a.name}
      title={clip ? `Download ${a.name}` : undefined}
    >
      <FileIcon />
      {clip ? (
        <span className="attachment-card-text">
          <span className="attachment-name">{clip}</span>
          <span className="attachment-note">
            This device can't play it here.
          </span>
        </span>
      ) : (
        <span className="attachment-name">{a.name}</span>
      )}
      <span className="attachment-size">{formatBytes(a.size)}</span>
    </a>
  );
}
