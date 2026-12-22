// When the channel screen marks its channel read, given the facts, and
// what a failed move of the marker leaves behind. The rule: once the
// newest message in the loaded range is after the reader's marker, the
// whole channel is read, up to its last message, however far beyond the
// range that is. A range that ends at or before the marker (opened at an
// old message) reads nothing. Moving the marker reads, on the server, the
// activity about every message it passes, which takes its alert counts
// with it (docs/architecture/messaging.md → Reads and unreads, Alert
// counts), so nothing is read here.

import type { Message } from "@stoop/gen/stoop/chat/v1/message_pb";

// The newest message in the loaded range, for the rule to compare with
// the marker: the newest shown that is not quiet. A quiet row (a system
// message: the channel renamed, its topic set) marks nothing unread, and
// the marker never lands on one, so one after the marker would ask for a
// read, and the refetches its channelRead brings, for nothing.
//
// The channel's last message (`lastMessageId`, the header's, never a
// quiet row) instead when it is newer than any message shown but not
// newer than the newest row the log holds (`newestHeld`, the view's
// newestId, quiet and hidden rows included): then every row after it is
// quiet, and the range reaches past it. That covers a newest page of
// nothing but quiet rows, whose last message is on an older page. A last
// message beyond what the log holds is not in the range, so it is never
// compared. "" when the range has no message.
export function newestToRead(messages: Message[], lastMessageId = "", newestHeld = ""): string {
  const newest = messages.findLast((message) => !message.quiet)?.id ?? "";
  return lastMessageId > newest && lastMessageId <= newestHeld ? lastMessageId : newest;
}

// Whether the range's newest message is past the reader's marker and this
// screen has not marked the channel read for it already.
export function markDue(newestId: string, readTo: string, marked: string): boolean {
  return newestId > readTo && newestId > marked;
}

// What the screen remembers between passes: the newest message it last
// marked the channel read for. A ref, so the screen can start it afresh
// for another channel.
export type ReadMemory = { marked: { current: string } };

export type Shown = {
  // The range's newest message, the marker and the session are all there.
  loaded: boolean;
  newestId: string;
  readTo: string;
  // The screen is on top with the app open.
  onScreen: boolean;
};

// One pass over what the screen shows. `readTo` moves when the server's
// channelRead comes back (core/channelHeader); until then `marked` is what
// stops the channel being marked twice for one message. A move that fails
// can be made again.
export function readShown(memory: ReadMemory, shown: Shown, markChannel: () => Promise<unknown>): Promise<void> | undefined {
  const { marked } = memory;
  if (!shown.loaded || !shown.onScreen) return;
  if (!markDue(shown.newestId, shown.readTo, marked.current)) return;
  marked.current = shown.newestId;
  return markChannel().then(
    () => {},
    () => {
      if (marked.current === shown.newestId) marked.current = "";
    },
  );
}
