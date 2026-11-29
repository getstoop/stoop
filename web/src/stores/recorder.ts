import { create } from "zustand";
import type { ClipKindName } from "../core/clips";

// The one recording in progress, for the whole app: a clip being made in
// some composer. api/recording.ts starts and ends it and writes here;
// the devices and the audio graph live in api/recorder.ts,
// api/cameraRecorder.ts and api/screenRecorder.ts. This is what the UI
// renders. A camera clip's dialog is the recording from the moment it
// opens until it closes, whether or not it is recording yet. A screen
// recording outlives its composer: it is drawn at the root of the app
// (components/Recorder/ScreenRecordingHost.tsx) from the press until its
// clip is added to the message or discarded.

// The composer a recording belongs to: a channel's, or one of its
// threads'.
export type RecordingOrigin = { channelId: string; threadRootId?: string };

// Where that composer is, for what is drawn away from it: the space to
// go back through ("" for a conversation) and what to call the place
// in a sentence ("#general", clipPlace in core/clips.ts).
export type RecordingPlace = { spaceId: string; label: string };

export function sameOrigin(a: RecordingOrigin, b: RecordingOrigin): boolean {
  return (
    a.channelId === b.channelId &&
    (a.threadRootId ?? "") === (b.threadRootId ?? "")
  );
}

// starting: the devices have been asked for. stopping: the file is
// being put together. A camera clip has two more: preview, before it
// records (the devices open, or the reason they are not), and review,
// the finished clip waiting to be added or thrown away. A screen
// recording has review and no preview.
export type RecordingState =
  | "starting"
  | "preview"
  | "recording"
  | "stopping"
  | "review";

// How many recent levels the strip draws.
export const LEVEL_BARS = 32;

export interface Recording {
  kind: ClipKindName;
  origin: RecordingOrigin;
  place?: RecordingPlace;
  state: RecordingState;
  elapsedMs: number;
  // Where it stops itself.
  limitMs: number;
  // The newest levels, 0..1, oldest first; at most LEVEL_BARS.
  levels: number[];
  // The microphone in use.
  deviceId?: string;
  // A camera clip: the camera in use and its picture while it is open.
  cameraId?: string;
  preview?: MediaStream;
  // Why the devices are not open, or a pick did not take, said in the
  // dialog.
  error?: string;
  // The clip under review.
  clip?: { file: File; durationMs: number };
  // A screen recording's microphone: recorded, silenced by its switch,
  // or not there (refused, missing, unplugged, or not given yet).
  microphone?: "on" | "muted" | "none";
  // The clip under review is in `finished`, on its way to its composer.
  adding?: boolean;
}

// A recording that ended with something to keep, waiting for the
// composer it was made in to take it.
export interface FinishedClip {
  kind: ClipKindName;
  origin: RecordingOrigin;
  file: File;
  durationMs: number;
  // A voice clip's bars.
  waveform?: Uint8Array;
}

export interface RecorderState {
  recording: Recording | null;
  finished: FinishedClip | null;
  // Why the last attempt did not start, for the composer it was asked in.
  error: { origin: RecordingOrigin; message: string } | null;
}

export const useRecorderStore = create<RecorderState>(() => ({
  recording: null,
  finished: null,
  error: null,
}));

// ---- A reviewed screen recording's way to its composer ----
//
// The review stays open, holding the clip, until the composer it was
// made for has taken it: that composer may only mount after the app has
// gone back to its conversation, and may never mount at all.

// Add: the clip under review is offered to its composer. Nothing
// changes unless a clip is under review and not on its way already.
export function handOver(state: RecorderState): Partial<RecorderState> {
  const recording = state.recording;
  if (recording?.state !== "review" || !recording.clip || recording.adding) {
    return {};
  }
  return {
    recording: { ...recording, adding: true, error: undefined },
    finished: {
      kind: recording.kind,
      origin: recording.origin,
      ...recording.clip,
    },
  };
}

// A composer asks for the finished clip: it gets the one made for it and
// no other, and taking it ends a review that was handing it over.
export function takeFinished(
  state: RecorderState,
  origin: RecordingOrigin,
): { clip: FinishedClip | null; next: Partial<RecorderState> } {
  const clip = state.finished;
  if (!clip || !sameOrigin(clip.origin, origin)) {
    return { clip: null, next: {} };
  }
  return {
    clip,
    next: state.recording?.adding
      ? { finished: null, recording: null }
      : { finished: null },
  };
}

// Nobody took the clip: it stays under review, with the reason.
export function handOverFailed(
  state: RecorderState,
  message: string,
): Partial<RecorderState> {
  const recording = state.recording;
  if (!recording?.adding) return {};
  return {
    recording: { ...recording, adding: false, error: message },
    finished: null,
  };
}

// Whether a recording is running in this composer.
export function recordingAt(
  state: RecorderState,
  origin: RecordingOrigin,
): boolean {
  return state.recording !== null && sameOrigin(state.recording.origin, origin);
}
