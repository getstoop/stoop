import { fileUrl, formatBytes } from "../../api/files";
import { attachmentLabel } from "../../core/attachments";
import type { Attachment } from "../../gen/stoop/chat/v1/message_pb";
import { DownloadIcon } from "../Icons";

// An attachment's name (a clip's kind and length), size and download. `overlay` lays it over the
// bottom of an image (shown on hover) or a video's still (always shown);
// an audio player's sits in a row of its own.
export function MediaCaption({
  attachment: a,
  overlay = false,
}: {
  attachment: Attachment;
  overlay?: boolean;
}) {
  const label = attachmentLabel(a);
  return (
    <figcaption
      className={`attachment-bar${overlay ? "" : " attachment-bar-static"}`}
    >
      <span className="attachment-name">{label}</span>
      <span className="attachment-size">{formatBytes(a.size)}</span>
      <a
        className="attachment-download"
        href={fileUrl(a.fileId)}
        download={a.name}
        title={`Download ${label}`}
        aria-label={`Download ${label}`}
      >
        <DownloadIcon />
      </a>
    </figcaption>
  );
}
