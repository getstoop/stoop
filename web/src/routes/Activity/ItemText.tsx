import { Fragment } from "react";
import { useMe } from "../../api/queries";
import { splitPreview } from "../../core/activityPreview";
import type { ActivityItem } from "../../gen/stoop/chat/v1/activity_pb";

// An item's words: its tag when it named everyone, then the preview with
// the reader's handle lit.
export function ItemText({ item }: { item: ActivityItem }) {
  const { data: me } = useMe();
  const tag = item.mentionsEntireChannel
    ? "@channel"
    : item.mentionsHere
      ? "@here"
      : "";
  return (
    <>
      {tag && <span className="activity-tag">{tag}</span>}
      {splitPreview(item.preview, me?.username ?? "").map((part, i) =>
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
