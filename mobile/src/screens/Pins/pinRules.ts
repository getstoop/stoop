import { Code, ConnectError } from "@connectrpc/connect";
import type { Outcome } from "@stoop/core/channelScreen";
import type { Pin } from "../../api/pins";

// The rules of the Pinned messages screen: what it shows for what it
// holds, and what a row says aloud.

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

// A row read aloud: who said it and when, the words (or the files'
// names), and who pinned it.
export function pinRowLabel(name: string, when: string, said: string, pinnedBy: string): string {
  const head = when ? `${name}, ${when}` : name;
  return `${said ? `${head}: ${said}` : head}. Pinned by ${pinnedBy}`;
}
