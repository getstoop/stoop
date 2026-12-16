import { Fragment } from "react";
import { useMe } from "../../api/queries";
import { splitPreview } from "../../core/activityPreview";
import type { ActivityItem } from "../../gen/stoop/chat/v1/activity_pb";

// An item's words: its tag when it named everyone, then the preview with
// the reader's handle lit. The tag stands for the @channel or @here in
// the words, so that one is not drawn twice.
export function ItemText({ item }: { item: ActivityItem }) {
  const { data: me } = useMe();
  const tag = item.mentionsEntireChannel
    ? "@channel"
    : item.mentionsHere
      ? "@here"
      : "";
  const parts = splitPreview(item.preview, me?.username ?? "");
  const tagged = parts.findIndex(
    (part) => part.mention && part.text.toLowerCase() === tag,
  );
  if (tag && tagged >= 0) {
    parts.splice(tagged, 1);
    const next = parts[tagged];
    if (tagged === 0 && next)
      parts[0] = { ...next, text: next.text.trimStart() };
  }
  return (
    <>
      {tag && <span className="activity-tag">{tag}</span>}
      {parts.map((part, i) =>
        part.mention ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: parts never reorder
          <span key={i} className="mention">
            {part.text}
          </span>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: parts never reorder
          <Fragment key={i}>{part.text}</Fragment>
        ),
      )}
    </>
  );
}
