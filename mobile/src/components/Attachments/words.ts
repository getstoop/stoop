import { attachmentLabel, formatBytes } from "@stoop/core/attachments";
import { clipTimes, clipTimeWords } from "@stoop/core/clipPlayer";
import { clipLabel } from "@stoop/core/clips";
import { type Attachment, ClipKind } from "@stoop/gen/stoop/chat/v1/message_pb";

// What a screen reader says for each file, and the words a card shows
// while it downloads. There is no alt text in Stoop, so an image is read
// by its name, led by its kind: a phone's names are "IMG_2041.jpg". A
// clip is worded by its kind and length wherever a file's name would
// be ("Camera clip, 0:18", core/attachments attachmentLabel): its name
// says only when it was recorded.

export const imageLabel = (attachment: Attachment) => `Image, ${attachment.name}`;

// "Video, IMG_2042.mov, 18.6 MB"; "Camera clip, 0:18, 4.1 MB".
export function videoLabel(attachment: Attachment): string {
  const clip = clipLabel(attachment.clip, attachment.durationMs);
  return `${clip || `Video, ${attachment.name}`}, ${formatBytes(attachment.size)}`;
}

// A grid's tile: "Image 2 of 4, IMG_2111.jpg", "Video 3 of 4, IMG_2112.mov",
// "Video 3 of 4, Screen recording, 2:31".
export const tileLabel = (attachment: Attachment, index: number, count: number, video = false) =>
  `${video ? "Video" : "Image"} ${index + 1} of ${count}, ${attachmentLabel(attachment)}`;

export const cardLabel = (attachment: Attachment) => `${attachmentLabel(attachment)}, ${formatBytes(attachment.size)}`;

// Under a clip's words on the card it gets when this phone can't play
// it, and that card as a screen reader reads it.
export const CANT_PLAY_CLIP = "This phone can't play it. Tap to share or save.";

export const unplayedClipLabel = (attachment: Attachment) => `${cardLabel(attachment)}. This phone can't play it.`;

export const isVoiceClip = (attachment: Attachment) => attachment.clip === ClipKind.VOICE;

export const expiredText = (attachment: Attachment) => `Expired attachment · ${formatBytes(attachment.size)}`;

export const expiredLabel = (attachment: Attachment) => `Expired attachment, ${formatBytes(attachment.size)}`;

const MB = 1024 * 1024;

// "1.1 of 2.4 MB": what has arrived of the whole, in the whole's unit.
// Below a megabyte, or before the first bytes, it only says it is going.
export function downloadedText(written: number, size: number | bigint): string {
  const total = Number(size);
  if (total < MB || written <= 0) return "Downloading…";
  return `${(Math.min(written, total) / MB).toFixed(1)} of ${formatBytes(total)}`;
}

// An audio file's button: "Play voice-note.m4a", "Pause voice-note.m4a";
// a voice clip's, "Play voice clip", "Pause voice clip".
export const audioLabel = (attachment: Attachment, playing: boolean) =>
  `${playing ? "Pause" : "Play"} ${isVoiceClip(attachment) ? "voice clip" : attachment.name}`;

// The track, as a screen reader's adjustable names it.
export const positionLabel = (attachment: Attachment) =>
  `Position in ${isVoiceClip(attachment) ? "voice clip" : attachment.name}`;

// Where it is, as that adjustable's value: "0:27 of 1:12"; a voice
// clip's in web's words, "27 seconds of 72".
export const positionWords = (voiceClip: boolean, position: number, total: number) =>
  voiceClip ? clipTimeWords(position, total) : `${clock(position)} of ${clock(Math.round(total))}`;

// "1:12", "12:05", "1:02:09".
export function clock(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const s = String(whole % 60).padStart(2, "0");
  const minutes = Math.floor(whole / 60);
  if (minutes < 60) return `${minutes}:${s}`;
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}:${s}`;
}

// The player's time: "0:27 / 1:12" once it has started, its length at
// rest. The length is known only once a player has read the file, so
// one never played says "0:00".
export function audioTime(started: boolean, position: number, duration: number): string {
  // A file's length is read a little short of its whole seconds (71.98
  // for a minute and twelve), so it is rounded; the position counts up.
  const length = clock(Math.round(duration));
  if (!started) return length;
  return duration > 0 ? `${clock(position)} / ${length}` : clock(position);
}

// A voice clip's time, as web's player words it (core/clipPlayer
// clipTimes): "0:15 / 0:42", at rest too, so the bars beside it keep
// their room as it starts; the elapsed time alone while the length is
// unknown.
export const voiceClipTime = (position: number, total: number) => clipTimes(position, total);
