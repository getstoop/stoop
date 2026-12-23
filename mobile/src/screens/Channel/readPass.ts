// When the channel screen marks its channel read, given the facts, and
// what a failed move of the marker leaves behind. The thread screen reads
// its thread by the same rule, its replies for the messages and the
// thread's own marker for the channel's. The rule: once the newest
// message in the loaded range is after the reader's marker, the whole
// channel is read, up to its last message, however far beyond the
// range that is. A range that ends at or before the marker (opened at an
// old message) reads nothing, and neither does a message that arrives
// while the reader is away from the latest, until they are back there. A
// channel never opened has no marker: nothing in it is read yet, so there
// is nothing for a page to pass, and only a range that reaches the
// channel's newest message reads it. Moving the marker reads, on the server, the
// activity about every message it passes, which takes its alert counts
// with it (docs/architecture/messaging.md → Reads and unreads, Alert
// counts), so nothing is read here.

import type { Message } from "@stoop/gen/stoop/chat/v1/message_pb";

// The newest message in the loaded range that the reader has seen
// (`seenTo`, unseen.ts: all of a page, but not what arrived while they were
// away from the latest), for the rule to compare with the marker: the
// newest that is not quiet. A quiet row (a system message: the channel
// renamed, its topic set) marks nothing unread, and the marker never lands
// on one, so one after the marker would ask for a read, and the refetches
// its channelRead brings, for nothing.
//
// The channel's last message (`lastMessageId`, the header's, never a
// quiet row) instead when it is newer than any such message but not
// after `seenTo`, which counts quiet and hidden rows: then every row
// after it is quiet, and the range reaches past it. That covers a newest
// page of nothing but quiet rows, whose last message is on an older page.
// A last message after `seenTo` is not in the range, or not seen, so it is
// never compared. "" when there is no message. A thread has no quiet
// rows, and gives no last message ("").
export function newestToRead(messages: Message[], lastMessageId: string, seenTo: string): string {
  const newest = messages.findLast((message) => !message.quiet && message.id <= seenTo)?.id ?? "";
  return lastMessageId > newest && lastMessageId <= seenTo ? lastMessageId : newest;
}

// Whether the range's newest message is past the reader's marker and this
// screen has not marked the channel read for it already. With no marker
// (`readTo` ""), whether the range reaches the newest message (`live`).
export function markDue(newestId: string, readTo: string, marked: string, live: boolean): boolean {
  if (readTo === "" && !live) return false;
  return newestId > readTo && newestId > marked;
}

// What the screen remembers between passes: the newest message it last
// marked the channel read for, until the marker gets there. A ref, so the
// screen can start it afresh for another channel.
export type ReadMemory = { marked: { current: string } };

export type Shown = {
  // The range's newest message, the marker and the session are all there,
  // and the channel is not still on its way to a message it is opened at.
  loaded: boolean;
  newestId: string;
  // "" in a channel never opened.
  readTo: string;
  // The range reaches the channel's newest message.
  live: boolean;
  // The screen is on top with the app open.
  onScreen: boolean;
};

// One pass over what the screen shows. `readTo` moves when the server's
// channelRead comes back (core/channelHeader), a thread's with the answer
// or its threadRead (core/channelScreen); until then `marked` is what
// stops it being marked twice for one message. Once it has moved that is
// forgotten, so a marker put back by an answer the server gave before the
// read is moved again. A move that fails can be made again.
export function readShown(memory: ReadMemory, shown: Shown, mark: () => Promise<unknown>): Promise<void> | undefined {
  const { marked } = memory;
  if (shown.readTo >= marked.current) marked.current = "";
  if (!shown.loaded || !shown.onScreen) return;
  if (!markDue(shown.newestId, shown.readTo, marked.current, shown.live)) return;
  marked.current = shown.newestId;
  return mark().then(
    () => {},
    () => {
      if (marked.current === shown.newestId) marked.current = "";
    },
  );
}
