import type { LinkedMessage } from "@stoop/core/shareLinks";

// Where a linked message is from the screen its card was tapped on, a
// channel's or (`rootId`) a thread's: "here" when that screen shows it,
// "under" when its channel is the one under the thread, and "elsewhere"
// for a screen to push.
export function linkedPlace(
  target: LinkedMessage,
  { channelId, rootId }: { channelId: string; rootId?: string },
): "here" | "under" | "elsewhere" {
  if (target.channelId !== channelId) return "elsewhere";
  if ((rootId ?? "") === target.threadRootId) return "here";
  return target.threadRootId ? "elsewhere" : "under";
}
