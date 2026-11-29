// Clips: recordings made in the composer and sent as ordinary
// attachments (docs/architecture/files.md → Clips). The rules both apps
// share: which format to record, how long a clip may run, the 64 bars a
// voice clip carries, a WAV file's bytes, a clip's file name, and how a
// preview words one.

import { ClipKind } from "../gen/stoop/chat/v1/message_pb";

// The kinds as the upload form's `clip` field names them.
export type ClipKindName = "voice" | "camera" | "screen";

export const CLIP_KIND_NAMES: readonly ClipKindName[] = [
  "voice",
  "camera",
  "screen",
];

// A wire kind as its name; null for a file that is not a clip.
export function clipKindName(kind: ClipKind): ClipKindName | null {
  switch (kind) {
    case ClipKind.VOICE:
      return "voice";
    case ClipKind.CAMERA:
      return "camera";
    case ClipKind.SCREEN:
      return "screen";
    default:
      return null;
  }
}

// ---- Format ----

// The recorder types each kind asks for, best first. Each names its
// codecs: a bare "audio/mp4" or "video/mp4" leaves the browser to pick
// what goes inside, and what every device plays is AAC, and H.264 with
// AAC. The H.264 level is the one that holds the kind's picture: 3.1
// (42E01F) for a camera's 720p, 4.0 (640028) for a screen's 1080p.
export const CLIP_TYPES: Record<ClipKindName, readonly string[]> = {
  voice: ["audio/mp4;codecs=mp4a.40.2"],
  camera: ["video/mp4;codecs=avc1.42E01F,mp4a.40.2"],
  screen: ["video/mp4;codecs=avc1.640028,mp4a.40.2"],
};

// What a kind is recorded as: the first of its types the device
// supports; failing that, WAV for a voice clip (written in code, so it
// needs no encoder) and nothing for video.
export type ClipFormat = { mimeType: string } | "wav" | null;

export function clipFormat(
  kind: ClipKindName,
  supported: readonly string[],
): ClipFormat {
  const mimeType = CLIP_TYPES[kind].find((type) => supported.includes(type));
  if (mimeType) return { mimeType };
  return kind === "voice" ? "wav" : null;
}

// ---- Limits ----

const MINUTE_MS = 60_000;

export const CLIP_LIMIT_MS: Record<ClipKindName, number> = {
  voice: 10 * MINUTE_MS,
  camera: 3 * MINUTE_MS,
  screen: 5 * MINUTE_MS,
};

// What the recorder is asked for, in bits per second: a voice clip's
// sound, and the picture of the other two, whose sound is a voice
// clip's again.
export const CLIP_BITS_PER_SECOND: Record<ClipKindName, number> = {
  voice: 48_000,
  camera: 2_500_000,
  screen: 1_500_000,
};

// The WAV fallback: 16 kHz, mono, 16 bits.
export const WAV_SAMPLE_RATE = 16_000;
export const WAV_BYTES_PER_SECOND = WAV_SAMPLE_RATE * 2;
export const WAV_HEADER_BYTES = 44;

// An encoder's bitrate is a target, and the container adds its own
// bytes: a tenth of the cap is left for both. WAV's size is exact.
const ENCODED_HEADROOM = 0.9;

// Everything a kind's file holds, in bits per second: a clip with a
// picture carries a voice clip's sound beside it.
function clipBitsPerSecond(kind: ClipKindName): number {
  const picture = CLIP_BITS_PER_SECOND[kind];
  return kind === "voice" ? picture : picture + CLIP_BITS_PER_SECOND.voice;
}

// How long a clip may run: the kind's limit, or less where a file that
// long would not fit the server's cap on one upload. Whole seconds.
export function clipLimitMs(
  kind: ClipKindName,
  maxUploadBytes: number,
  wav = false,
): number {
  const seconds = wav
    ? (maxUploadBytes - WAV_HEADER_BYTES) / WAV_BYTES_PER_SECOND
    : (maxUploadBytes * ENCODED_HEADROOM) / (clipBitsPerSecond(kind) / 8);
  const fits = Math.max(0, Math.floor(seconds)) * 1000;
  return Math.min(CLIP_LIMIT_MS[kind], fits);
}

// The limit's last stretch, counted down.
export const CLIP_COUNTDOWN_MS = 30_000;

// What a running recording shows of its time, in whole seconds: how
// long so far, how long is left, and whether the limit is close enough
// to count down.
export function clipProgress(
  elapsedMs: number,
  limitMs: number,
): { elapsed: number; left: number; closing: boolean } {
  const elapsed = Math.floor(Math.max(0, elapsedMs) / 1000);
  const left = Math.max(0, Math.ceil(limitMs / 1000) - elapsed);
  return { elapsed, left, closing: left * 1000 <= CLIP_COUNTDOWN_MS };
}

// ---- Waveform ----

export const WAVEFORM_BARS = 64;

// Level samples (0..1, evenly spaced over the recording) as the bars a
// voice clip carries: each bar is the loudest sample of its share, as a
// byte. Fewer samples than bars are stretched; none is silence.
export function reduceWaveform(levels: ArrayLike<number>): Uint8Array {
  const bars = new Uint8Array(WAVEFORM_BARS);
  const count = levels.length;
  if (count === 0) return bars;
  for (let bar = 0; bar < WAVEFORM_BARS; bar++) {
    const from = Math.floor((bar * count) / WAVEFORM_BARS);
    const to = Math.max(
      from + 1,
      Math.floor(((bar + 1) * count) / WAVEFORM_BARS),
    );
    let peak = 0;
    for (let index = from; index < to && index < count; index++) {
      const level = levels[index];
      if (level > peak) peak = level;
    }
    bars[bar] = Math.round(Math.min(1, Math.max(0, peak)) * 255);
  }
  return bars;
}

const BASE64 =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

// Standard base64, padded: what the upload's `waveform` field takes.
// Written out because the phone has no btoa to lean on.
export function base64(bytes: Uint8Array): string {
  let out = "";
  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index];
    const second = bytes[index + 1];
    const third = bytes[index + 2];
    out += BASE64[first >> 2];
    out += BASE64[((first & 3) << 4) | ((second ?? 0) >> 4)];
    out +=
      second === undefined
        ? "="
        : BASE64[((second & 15) << 2) | ((third ?? 0) >> 6)];
    out += third === undefined ? "=" : BASE64[third & 63];
  }
  return out;
}

// What marks an upload as a clip.
export type ClipFields = {
  kind: ClipKindName;
  durationMs: number;
  // A voice clip's bars, from reduceWaveform.
  waveform?: Uint8Array;
};

// The longest length the server takes: an hour.
const MAX_DURATION_MS = 3_600_000;

// A clip as the upload form's fields beside the file (`clip`,
// `duration_ms`, `waveform`): a whole length within the server's bounds,
// and the bars only for a voice clip that has all of them.
export function clipFormFields(clip: ClipFields): Record<string, string> {
  const durationMs = Math.round(clip.durationMs);
  const fields: Record<string, string> = { clip: clip.kind };
  if (durationMs >= 1) {
    fields.duration_ms = String(Math.min(durationMs, MAX_DURATION_MS));
  }
  if (clip.kind === "voice" && clip.waveform?.length === WAVEFORM_BARS) {
    fields.waveform = base64(clip.waveform);
  }
  return fields;
}

// ---- WAV ----

// A WAV file of mono 16-bit PCM: the 44-byte header, then the samples,
// little-endian.
export function wavBytes(samples: Int16Array, sampleRate: number): Uint8Array {
  const dataBytes = samples.length * 2;
  const buffer = new ArrayBuffer(WAV_HEADER_BYTES + dataBytes);
  const view = new DataView(buffer);
  const ascii = (offset: number, text: string) => {
    for (let index = 0; index < text.length; index++) {
      view.setUint8(offset + index, text.charCodeAt(index));
    }
  };
  ascii(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  view.setUint32(16, 16, true); // the fmt chunk's size
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // bytes per second
  view.setUint16(32, 2, true); // bytes per frame
  view.setUint16(34, 16, true); // bits per sample
  ascii(36, "data");
  view.setUint32(40, dataBytes, true);
  for (let index = 0; index < samples.length; index++) {
    view.setInt16(WAV_HEADER_BYTES + index * 2, samples[index], true);
  }
  return new Uint8Array(buffer);
}

// ---- Names and wording ----

const CLIP_WORDS: Record<ClipKindName, string> = {
  voice: "Voice clip",
  camera: "Camera clip",
  screen: "Screen recording",
};

// A kind in words, as a label names it: "Camera clip".
export function clipName(kind: ClipKindName): string {
  return CLIP_WORDS[kind];
}

// The file extension a recording takes: sound alone in MP4 is .m4a.
export function clipExtension(kind: ClipKindName, format: ClipFormat): string {
  if (format === "wav") return "wav";
  return kind === "voice" ? "m4a" : "mp4";
}

// "Voice clip 2026-11-28 14.05.m4a", in the device's own time. A dot in
// the time, because a colon is not allowed in a file name everywhere.
export function clipFileName(
  kind: ClipKindName,
  at: Date,
  extension: string,
): string {
  const two = (value: number) => String(value).padStart(2, "0");
  const day = `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
  const time = `${two(at.getHours())}.${two(at.getMinutes())}`;
  return `${CLIP_WORDS[kind]} ${day} ${time}.${extension}`;
}

// Whole seconds as m:ss.
export function clock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

// A clip's length as m:ss: to the nearest second, and never 0:00 for a
// clip that has a length. "" when the length is unknown.
export function clipLength(durationMs: number): string {
  if (durationMs <= 0) return "";
  return clock(Math.max(Math.floor((durationMs + 500) / 1000), 1));
}

const counted = (count: number, unit: string) =>
  `${count} ${unit}${count === 1 ? "" : "s"}`;

// A clip's length in words, to the nearest second and never nothing:
// "2 minutes 31 seconds", "1 minute", "45 seconds".
export function clipLengthWords(durationMs: number): string {
  const total = Math.max(Math.floor((Math.max(0, durationMs) + 500) / 1000), 1);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  if (minutes === 0) return counted(seconds, "second");
  if (seconds === 0) return counted(minutes, "minute");
  return `${counted(minutes, "minute")} ${counted(seconds, "second")}`;
}

// A clip's size in words: whole megabytes ("27 MB"), and kilobytes
// under one ("640 KB").
export function clipSizeWords(bytes: number): string {
  const megabyte = 1024 * 1024;
  if (bytes >= megabyte) return `${Math.round(bytes / megabyte)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

// Where a clip is for, as a line shown away from there names it: a
// channel by its name as given ("#game-night"), a conversation by who
// is in it, the reader's own notes as that, and a thread as one in any
// of those. "" when the place has no name yet (its record has not
// loaded), for the caller to leave the place out.
export function clipPlace(place: {
  name: string;
  conversation?: boolean;
  notes?: boolean;
  thread?: boolean;
}): string {
  if (!place.notes && !place.name.trim()) return "";
  const where = place.notes
    ? "your notes"
    : place.conversation
      ? `your conversation with ${place.name}`
      : place.name;
  return place.thread ? `a thread in ${where}` : where;
}

// Words that begin a sentence: "your notes" as "Your notes". A name
// that starts with a mark ("#general") is left as it is.
export function sentenceStart(words: string): string {
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// How a preview names a clip: its kind and, when known, its length
// ("Voice clip, 0:42"), as clipLabel in internal/chat/clips.go words it.
// "" for a file that is not a clip.
export function clipLabel(kind: ClipKind, durationMs: number): string {
  const name = clipKindName(kind);
  if (!name) return "";
  const length = clipLength(durationMs);
  return length ? `${CLIP_WORDS[name]}, ${length}` : CLIP_WORDS[name];
}
