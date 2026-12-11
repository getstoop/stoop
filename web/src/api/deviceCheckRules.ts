import { clock } from "../core/clips";

// The rules of the camera and microphone check's recorded test
// (api/deviceCheck.ts), apart from anything that touches a device: its
// stages, what the dialog's two buttons say and do at each, the length
// a test may run, and the sample arithmetic. Pure, so
// deviceCheckRules.test.ts holds them.

// ready: nothing recorded. starting: the microphone and the loopback
// are opening. recording, then stopping while the last samples arrive.
// review: the test is in memory and can be played.
export type CheckStage =
  | "ready"
  | "starting"
  | "recording"
  | "stopping"
  | "review";

// What can happen to a test. "failed" is anything that ends it without
// a recording: a device that would not open, a lost microphone.
export type CheckEvent =
  | "record"
  | "started"
  | "stop"
  | "recorded"
  | "discard"
  | "failed";

// The stage after an event; an event that means nothing at a stage
// leaves it as it is.
export function nextStage(stage: CheckStage, event: CheckEvent): CheckStage {
  switch (event) {
    case "record":
      return stage === "ready" || stage === "review" ? "starting" : stage;
    case "started":
      return stage === "starting" ? "recording" : stage;
    case "stop":
      return stage === "recording" ? "stopping" : stage;
    case "recorded":
      return stage === "stopping" ? "review" : stage;
    case "discard":
    case "failed":
      return "ready";
  }
}

// A test stops itself here.
export const CHECK_LIMIT_MS = 15_000;

export function limitReached(elapsedMs: number): boolean {
  return elapsedMs >= CHECK_LIMIT_MS;
}

// Whether the person is muted to the room for the test: from the press
// that starts one until it is thrown away or the dialog closes, so
// neither the test nor its playback reaches anyone.
export function holdsMute(stage: CheckStage): boolean {
  return stage !== "ready";
}

// The hold itself: whether the check unmutes the person when it lets
// go. Only for someone the check muted, who has not touched their mute
// since.
export interface MuteHold {
  restore: boolean;
}

// The microphone as it stands when a rule is asked.
export interface MicNow {
  muted: boolean;
  // Push to talk is on in this page: muted is how the microphone rests,
  // and an open one is a key being held.
  pushToTalk: boolean;
}

// A press on Record a test or Record again. A test only ever runs
// muted, so whatever happened since the last press, the call is muted
// now if it is not (mute). A hold already there keeps what it decided.
export function holdForTest(
  hold: MuteHold | null,
  now: MicNow,
): { hold: MuteHold; mute: boolean } {
  return {
    hold: hold ?? { restore: !now.muted && !now.pushToTalk },
    mute: !now.muted,
  };
}

// The person changed their own mute while the check held it (the mic
// button's shortcut, push to talk, the desktop app's keys): it is theirs
// from here on, and the check leaves it as it finds it.
export function takenOver(): MuteHold {
  return { restore: false };
}

// Whether that change ends the test: an open microphone would carry the
// test, or its playback, to the room.
export function endsTest(muted: boolean): boolean {
  return !muted;
}

// Whether the check unmutes as it lets go. Not someone deafened
// meanwhile (unmuting would undeafen them), and never with push to talk
// on, whenever it was turned on.
export function restoresMic(
  hold: MuteHold,
  now: MicNow & { connected: boolean; deafened: boolean },
): boolean {
  return (
    hold.restore &&
    now.connected &&
    now.muted &&
    !now.deafened &&
    !now.pushToTalk
  );
}

// Whether noise removal is between two states: being fetched and
// started, or on its way off (the model stays on the call until the
// microphone has been reopened without it). The call is about to reopen
// its microphone, so a test waits.
export function noiseSettling(noise: {
  enabled: boolean;
  phase: "off" | "loading" | "on";
}): boolean {
  return noise.phase === "loading" || (noise.phase === "on" && !noise.enabled);
}

export type CheckAction = "close" | "record" | "stop" | "discard";

export interface CheckButton {
  label: string;
  action: CheckAction;
  // Drawn dimmed, and a press does nothing.
  waiting?: boolean;
}

// The dialog's two buttons at a stage. A test cannot start while noise
// removal is still getting ready (preparing): the microphone is about
// to be reopened for it.
export function checkButtons(
  stage: CheckStage,
  preparing: boolean,
): { main: CheckButton; other: CheckButton } {
  switch (stage) {
    case "review":
      return {
        main: { label: "Done", action: "close" },
        other: { label: "Record again", action: "record", waiting: preparing },
      };
    case "recording":
    case "stopping":
      return {
        main: { label: "Stop", action: "stop", waiting: stage === "stopping" },
        other: { label: "Discard", action: "discard" },
      };
    default:
      return {
        main: {
          label: "Record a test",
          action: "record",
          waiting: stage === "starting" || preparing,
        },
        other: { label: "Close", action: "close" },
      };
  }
}

// "Recording 0:04": the status beside the input level while a test runs.
export function recordingStatus(elapsedMs: number): string {
  return `Recording ${clock(Math.floor(Math.max(0, elapsedMs) / 1000))}`;
}

// "0:04 / 0:09": where the playback is and how long the test runs, in
// whole seconds; a test with any length is never 0:00 long.
export function playbackTime(positionMs: number, durationMs: number): string {
  const total = Math.max(1, Math.round(durationMs / 1000));
  const at = Math.min(total, Math.floor(Math.max(0, positionMs) / 1000));
  return `${clock(at)} / ${clock(total)}`;
}

// Chunks of samples end to end as one array, cut off at maxSamples.
export function joinSamples(
  chunks: Float32Array[],
  maxSamples: number,
): Float32Array {
  let length = 0;
  for (const chunk of chunks) length += chunk.length;
  length = Math.max(0, Math.min(length, Math.floor(maxSamples)));
  const joined = new Float32Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    if (offset >= length) break;
    const part = chunk.subarray(0, length - offset);
    joined.set(part, offset);
    offset += part.length;
  }
  return joined;
}
