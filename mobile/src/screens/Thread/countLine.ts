import type { GroupedRow } from "@stoop/core/grouping";

// The line under a thread's root: how many replies it has.
export const countLabel = (replyCount: number) =>
  replyCount === 0 ? "No replies yet" : `${replyCount} ${replyCount === 1 ? "reply" : "replies"}`;

// The count and the "New" line as one divider, as a channel's day and
// "New" lines share one (core/grouping groupedRows).
export const countAndNewLabel = (replyCount: number) => `${countLabel(replyCount)} · New`;

// The "New" row that sits right under the head, and so takes its count:
// the list's oldest row (`rows` are newest first), while the head is
// shown. The row keeps its key, by which the list lands on it.
export function newUnderHead(rows: GroupedRow[], headShown: boolean): GroupedRow | undefined {
  const oldest = headShown ? rows.at(-1) : undefined;
  return oldest?.kind === "new" ? oldest : undefined;
}
