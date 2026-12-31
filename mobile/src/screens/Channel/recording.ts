import { MAX_ATTACHMENTS, splitForSend } from "@stoop/core/attachments";
import {
  type ClipFields,
  clipFileName,
  clipLimitMs,
  clock,
  reduceWaveform,
} from "@stoop/core/clips";

// A voice clip's rules on the phone, as plain arithmetic: the level the
// recorder reports as a bar's height, the samples a waveform is made
// from, what the recording strip says of the time, why the microphone
// button can't record, and what a send takes of the files held. The
// rules both apps share are core/clips; useVoiceRecorder.ts runs the
// recorder.

// ---- Level ----

// The range drawn, in dBFS, as web's microphone meter has it
// (api/micLevel.ts): a room's noise ends at the floor and a raised voice
// reaches the top.
export const FLOOR_DB = -50;
export const TOP_DB = -10;

// A level the recorder reports (dBFS, 0 at full scale, -160 for silence)
// as 0..1. None, or one that is no number, is silence.
export function levelFromDb(db: number | undefined | null): number {
  if (db === undefined || db === null || Number.isNaN(db)) return 0;
  return Math.min(1, Math.max(0, (db - FLOOR_DB) / (TOP_DB - FLOOR_DB)));
}

// How often the recorder is asked for its level and its time.
export const SAMPLE_MS = 100;

// The level stands for every sample due since the last one, so the
// samples stay even in time when a reading comes late (web's recorder
// fills the same way).
export function fillLevels(levels: number[], level: number, elapsedMs: number): void {
  while (levels.length < elapsedMs / SAMPLE_MS) levels.push(level);
}

// How many recent levels the strip draws.
export const LEVEL_BARS = 28;

// The newest levels for the strip, oldest first, padded with silence at
// the front so the newest is always the last bar.
export function recentLevels(levels: readonly number[], count = LEVEL_BARS): number[] {
  const recent = levels.slice(-count);
  return [...new Array<number>(count - recent.length).fill(0), ...recent];
}

// ---- Time ----

// How long a voice clip made now may run, for this server's cap on one
// file; under a second is no clip at all (TOO_SMALL).
export const voiceLimitMs = (maxUploadBytes: number) => clipLimitMs("voice", maxUploadBytes);

export const TOO_SMALL = "This server's file size limit is too small for a clip.";

// The limit's last stretch, counted down.
export const COUNTDOWN_MS = 30_000;

// What the strip says: the time so far, and the limit ("10:00 max") or,
// for its last thirty seconds, what is left of it ("0:29 left", drawn in
// the accent), as web's strip words them.
export function recordingClock(
  elapsedMs: number,
  limitMs: number,
): { elapsed: string; limit: string; closing: boolean } {
  const seconds = Math.floor(Math.max(0, elapsedMs) / 1000);
  const left = Math.max(0, Math.ceil(limitMs / 1000) - seconds);
  const closing = left * 1000 <= COUNTDOWN_MS;
  return {
    elapsed: clock(seconds),
    limit: closing ? `${clock(left)} left` : `${clock(Math.floor(limitMs / 1000))} max`,
    closing,
  };
}

// Whether the recording has reached its limit and stops itself.
export const atLimit = (elapsedMs: number, limitMs: number) => elapsedMs >= limitMs;

// ---- The microphone button ----

export const FULL = `At most ${MAX_ATTACHMENTS} files per message`;

// Why the microphone can't record now, or null: a call has the
// microphone (one just left still has it until its connection has
// closed, call/callBar callHasAudio), another composer is recording
// (the app records one clip at a time), or the message has no room for
// another file (a recording takes one of the ten as it starts, and
// nothing can be picked while it runs).
export function micBlocked(callHasAudio: boolean, held: number, elsewhere = false): string | null {
  if (callHasAudio) return "Leave the call to record";
  if (elsewhere) return "Already recording";
  return held >= MAX_ATTACHMENTS ? FULL : null;
}

export const MIC_REFUSED = "Allow the microphone to record.";
export const TOO_SHORT = "That was too short to keep.";
export const UNSAVED = "The recording could not be saved.";
export const NOT_STARTED = "Couldn't start recording.";

// ---- What is kept ----

// Under this a recording is a slip of the finger, not a clip.
export const MIN_CLIP_MS = 500;

// Whether a recording that ended is a clip to hold: long enough, with a
// file that has something in it (`size`, nothing when it can't be
// read). A clip that could only fail to upload is never held.
export function keepable(durationMs: number, size: number | undefined): "keep" | "short" | "unsaved" {
  if (durationMs < MIN_CLIP_MS) return "short";
  return size ? "keep" : "unsaved";
}

// ---- The clip ----

// A finished recording as the composer holds it: named for when it was
// made, with its length and the 64 bars of its levels.
export function recordedClip(
  uri: string,
  durationMs: number,
  levels: readonly number[],
  at: Date,
): { uri: string; name: string; type: string; kind: "audio"; clip: ClipFields } {
  return {
    uri,
    name: clipFileName("voice", at, "m4a"),
    type: "audio/mp4",
    kind: "audio",
    clip: { kind: "voice", durationMs: Math.round(durationMs), waveform: reduceWaveform(levels) },
  };
}

// ---- Files held ----

type Held = { uri: string; error?: string; clip?: ClipFields; refused?: boolean; uploadId?: string };

// Whether the item is a recording made here, its file the app's own: a
// voice clip. A camera clip's file is the system camera's, held as any
// picked file is (cameraClip.ts).
export const isRecording = (item: Held) => item.clip?.kind === "voice";

// Whether a file that failed can be uploaded again, from the file the
// item still names (`uri`): any whose upload failed. One sent in parts
// carries on from the bytes the server kept when it holds an upload for
// it; every other starts afresh. Not one refused here before any upload
// (too big, empty), which would only fail the same way; what the server
// refused is not told apart from a connection lost, and can be tried.
export const canRetry = (item: Held) => !!item.error && !item.refused;

// What the retry control says it will do, which is what trying again
// does with the item (useAttachments `retry`): carry on when the item
// holds an upload the server started for it (`uploadId`, only ever a
// file sent in parts), and send the whole file again when it holds
// none.
export const retryHint = (item: Held) => (item.uploadId ? "Carries on with the upload" : "Uploads the file again");

// What a send takes and what it leaves, by web's rule (core/attachments
// splitForSend): a file that can be tried again stays, and one refused
// before any upload goes with the send, to be dropped.
export function splitPending<Item extends Held>(items: Item[]): { sent: Item[]; kept: Item[] } {
  const { sent, kept } = splitForSend(
    items.map((item) => ({ item, error: item.error, file: canRetry(item) ? item.uri : undefined })),
  );
  return { sent: sent.map((entry) => entry.item), kept: kept.map((entry) => entry.item) };
}

// The recordings among them: files of the app's own making, deleted
// when their item goes.
export const recordingUris = (items: readonly Held[]): string[] =>
  items.flatMap((item) => (isRecording(item) ? [item.uri] : []));
