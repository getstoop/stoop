// Where the reader is in the open channel's timeline, so opening
// Activity beside it keeps their place: the message at the middle of the
// view, or the nearest to it (a jump lands a message in the middle), or
// nothing when they are at the newest, where the channel opens anyway.

// The same distance from the bottom that counts as at the newest in the
// timeline (MessageList's NEAR_BOTTOM).
const NEAR_BOTTOM = 120;

// A voice room's chat sits in the side panel on a wide screen; a thread
// there has rows of its own (thread-msg-), so only a channel's timeline
// counts.
export function readingPlace(root: ParentNode = document): string | undefined {
  const list =
    root.querySelector<HTMLElement>(".channel-view .message-list") ??
    root.querySelector<HTMLElement>(
      '.side-panel .message-list:has([id^="msg-"])',
    );
  if (!list) return undefined;
  if (list.scrollHeight - list.scrollTop - list.clientHeight < NEAR_BOTTOM) {
    return undefined;
  }
  const box = list.getBoundingClientRect();
  const middle = box.top + box.height / 2;
  // The message across the middle, or, where that is a divider (a day,
  // the new line), the first message below it, else the last above.
  let above: string | undefined;
  for (const row of list.querySelectorAll<HTMLElement>('[id^="msg-"]')) {
    const rect = row.getBoundingClientRect();
    if (rect.bottom > middle) return row.id.slice(4);
    above = row.id.slice(4);
  }
  return above;
}
