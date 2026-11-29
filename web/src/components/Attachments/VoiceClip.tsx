import { useState } from "react";
import { fileUrl } from "../../api/files";
import type { Attachment } from "../../gen/stoop/chat/v1/message_pb";
import { ClipPlayer } from "../ClipPlayer";
import { DownloadIcon } from "../Icons";
import { AttachmentCard } from "./AttachmentCard";

// A sent voice clip: the clip player on the attachment's bytes, with the
// length and bars the attachment carries, and a download at its end. A
// file the browser cannot play gets the download card, as any audio does.
export function VoiceClip({ attachment: a }: { attachment: Attachment }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <AttachmentCard attachment={a} />;
  return (
    <div className="attachment-voice">
      <ClipPlayer
        src={fileUrl(a.fileId)}
        durationMs={a.durationMs}
        waveform={a.waveform}
        onError={() => setFailed(true)}
      >
        <a
          className="attachment-download"
          href={fileUrl(a.fileId)}
          download={a.name}
          title="Download"
          aria-label="Download voice clip"
        >
          <DownloadIcon />
        </a>
      </ClipPlayer>
    </div>
  );
}
