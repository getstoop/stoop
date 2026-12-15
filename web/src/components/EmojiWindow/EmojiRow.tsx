import { timestampDate } from "@bufbuild/protobuf/wkt";
import { fileUrl } from "../../api/files";
import { isAnimated } from "../../core/customEmoji";
import { shortDate } from "../../core/dates";
import type { CustomEmoji } from "../../gen/stoop/chat/v1/emoji_pb";
import { DeletedMark } from "../DeletedMark";

// One emoji in the window's list: its still, its name, who added it and
// when, and Remove where the server says the reader may.
export function EmojiRow({
  emoji,
  meId,
  onRemove,
}: {
  emoji: CustomEmoji;
  meId: string | undefined;
  onRemove: (emoji: CustomEmoji) => void;
}) {
  const by = emoji.addedBy;
  const who = by?.id === meId ? "you" : by?.displayName || by?.username;
  return (
    <li className="user-row emoji-row">
      <img
        className="emoji-row-image"
        src={fileUrl(emoji.stillFileId)}
        alt=""
        loading="lazy"
        decoding="async"
      />
      <div className="user-row-main">
        <span className="emoji-row-name">
          <strong>:{emoji.name}:</strong>
          {isAnimated(emoji) && <span className="badge">GIF</span>}
        </span>
        <span className="muted small">
          Added by {who}
          <DeletedMark deleted={by?.deleted} />
          {emoji.createdAt && `, ${shortDate(timestampDate(emoji.createdAt))}`}
        </span>
      </div>
      {emoji.mayRemove && (
        <div className="user-row-actions">
          <button
            type="button"
            className="chip danger"
            aria-label={`Remove :${emoji.name}:`}
            onClick={() => onRemove(emoji)}
          >
            Remove
          </button>
        </div>
      )}
    </li>
  );
}
