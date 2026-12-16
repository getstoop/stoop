// Where the reader is in the open channel's timeline, so opening
// Activity beside it keeps their place: the message at the middle of
// the view (a link lands a message in the middle), or nothing when they
// are at the newest, where the channel opens anyway.

// The same distance from the bottom that counts as at the newest in the
// timeline (MessageList's NEAR_BOTTOM).
const NEAR_BOTTOM = 120;

export function readingPlace(root: ParentNode = document): string | undefined {
  const list = root.querySelector<HTMLElement>(".channel-view .message-list");
  if (!list) return undefined;
  if (list.scrollHeight - list.scrollTop - list.clientHeight < NEAR_BOTTOM) {
    return undefined;
  }
  const box = list.getBoundingClientRect();
  const middle = box.top + box.height / 2;
  for (const row of list.querySelectorAll<HTMLElement>('[id^="msg-"]')) {
    const rect = row.getBoundingClientRect();
    if (rect.top <= middle && rect.bottom > middle) return row.id.slice(4);
  }
  return undefined;
}
