import { Code, ConnectError } from "@connectrpc/connect";
import type { Outcome } from "@stoop/core/channelScreen";
import { isPollRow } from "@stoop/core/polls";
import type { ServerEvent } from "@stoop/gen/stoop/realtime/v1/realtime_pb";
import type { Pin } from "../../api/pins";

// The rules of the Pinned messages screen: what it shows for what it
// holds, which events make its list stale, how many lines of a
// message a row shows, and what a row says aloud.

// The list as the screen holds it: the pins once an answer is in, or
// why there is none.
export type PinsLoad = { pins: Pin[] | null; failure: Outcome | null };

export const NO_PINS: PinsLoad = { pins: null, failure: null };

// Why a request for the list failed, as the channel's own outcomes: the
// sign-in over, the channel no longer the reader's (deleted, or a
// private one left), or the server out of reach.
export function pinsFailure(err: unknown): Outcome {
  if (err instanceof ConnectError) {
    if (err.code === Code.Unauthenticated) return "ended";
    if (err.code === Code.NotFound || err.code === Code.PermissionDenied) return "gone";
  }
  return "failed";
}

// What is held after an answer. A list already shown stays when a later
// request can't reach the server: it is asked for again on the next
// event or return to the screen.
export function afterAnswer(before: PinsLoad, answer: { pins: Pin[] } | { failure: Outcome }): PinsLoad {
  if ("pins" in answer) return { pins: answer.pins, failure: null };
  if (answer.failure === "failed" && before.pins) return before;
  return { pins: null, failure: answer.failure };
}

export type PinsView = Outcome | "loading" | "none" | "list";

// What the screen shows: the channel's own loss first (`outcome`, from
// its log), then the list's; the skeleton until both the channel
// (`known`) and the list are in.
export function pinsView(outcome: Outcome | null, known: boolean, load: PinsLoad): PinsView {
  if (outcome) return outcome;
  if (load.failure) return load.failure;
  if (!known || !load.pins) return "loading";
  return load.pins.length === 0 ? "none" : "list";
}

// Whether an event from the server's socket may have changed the
// channel's list, which is then asked for again. Ready follows a
// reconnect, after which anything may have been missed. A pin or an
// unpin in the channel carries the change, not the list. A message
// the list holds that was deleted has left it (the server drops the
// pin with no event of its own), and one that was edited reads
// differently. While a request for the list is out (`pending`) what it
// will hold isn't known, and its answer may have been read before the
// change, so any message of the channel deleted or edited counts.
// Every vote on a poll is an update of its message, and changes
// nothing a row shows (a poll's row is its question), so a poll's
// update never counts unless it is its deletion, as on web. Nothing
// else does: not another channel's events, nor, with no request out,
// an edit or a deletion of a message that isn't pinned.
export function staleAfter(
  payload: ServerEvent["payload"],
  channelId: string,
  pins: Pin[] | null,
  pending: boolean,
): boolean {
  const mayHold = (messageId: string) => pending || !!pins?.some((pin) => pin.message.id === messageId);
  switch (payload.case) {
    case "ready":
      return true;
    case "messagePinned":
      return payload.value.channelId === channelId;
    case "messageDeleted":
      return payload.value.channelId === channelId && mayHold(payload.value.messageId);
    case "messageUpdated": {
      const message = payload.value;
      if (message.channelId !== channelId || (isPollRow(message) && !message.deleted)) return false;
      return mayHold(message.id);
    }
    default:
      return false;
  }
}

// How many lines of a message's words a row shows.
export const LINES = 3;

// Whether a message's words, laid out at `height`, go on past the
// row's lines of `line` each, and so are faded out at the last. Half
// a line of grace: Android rounds each line up to whole pixels and
// the sum to a whole point, which puts exactly three lines a little
// over three times one.
export function wordsCut(height: number, line: number): boolean {
  return height > (LINES + 0.5) * line;
}

// A row read aloud: who said it and when, the words (or the files'
// names), and who pinned it.
export function pinRowLabel(name: string, when: string, said: string, pinnedBy: string): string {
  const head = when ? `${name}, ${when}` : name;
  return `${said ? `${head}: ${said}` : head}. Pinned by ${pinnedBy}`;
}
