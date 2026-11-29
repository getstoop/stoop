import { create } from "zustand";
import type { ClipKindName } from "../core/clips";

// The one recording in progress, for the whole app: a clip being made in
// some composer. api/recording.ts starts and ends it and writes here;
// the microphone and its audio graph live in api/recorder.ts. This is
// what the UI renders.

// The composer a recording belongs to: a channel's, or one of its
// threads'.
export type RecordingOrigin = { channelId: string; threadRootId?: string };

export function sameOrigin(a: RecordingOrigin, b: RecordingOrigin): boolean {
  return (
    a.channelId === b.channelId &&
    (a.threadRootId ?? "") === (b.threadRootId ?? "")
  );
}

// starting: the microphone has been asked for. stopping: the file is
// being put together.
export type RecordingState = "starting" | "recording" | "stopping";

// How many recent levels the strip draws.
export const LEVEL_BARS = 32;

export interface Recording {
  kind: ClipKindName;
  origin: RecordingOrigin;
  state: RecordingState;
  elapsedMs: number;
  // Where it stops itself.
  limitMs: number;
  // The newest levels, 0..1, oldest first; at most LEVEL_BARS.
  levels: number[];
  // The input in use.
  deviceId?: string;
}

// A recording that ended with something to keep, waiting for the
// composer it was made in to take it.
export interface FinishedClip {
  kind: ClipKindName;
  origin: RecordingOrigin;
  file: File;
  durationMs: number;
  waveform: Uint8Array;
}

interface RecorderState {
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

// Whether a recording is running in this composer.
export function recordingAt(
  state: RecorderState,
  origin: RecordingOrigin,
): boolean {
  return state.recording !== null && sameOrigin(state.recording.origin, origin);
}
