import { fileUrl } from "../../api/files";
import { attachmentKind } from "../../core/attachments";
import type { Attachment } from "../../gen/stoop/chat/v1/message_pb";

// The most images a linked message's card shows.
const MOST = 4;

// A linked message's images as small squares under its words, drawn from
// their thumbnails: a glimpse, not the gallery. Its other files are left
// out. Nothing when it has no images.
export function LinkedMessageThumbs({
  attachments,
}: {
  attachments: Attachment[];
}) {
  const images = attachments
    .filter((a) => attachmentKind(a) === "image")
    .slice(0, MOST);
  if (images.length === 0) return null;
  return (
    <div className="linked-message-thumbs">
      {images.map((a) => (
        <img
          key={a.fileId}
          src={fileUrl(a.thumbnailFileId || a.fileId)}
          alt={a.name}
          loading="lazy"
        />
      ))}
    </div>
  );
}
