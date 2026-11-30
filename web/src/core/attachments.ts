// Message attachments as both apps handle them: the limits, the queue
// that keeps uploads inside the server's per-account allowance, the rule
// that puts a refused send's files back, how a file's size and type are
// shown, and how a received file is drawn.

import type { Attachment, Message } from "../gen/stoop/chat/v1/message_pb";
import { clipLabel } from "./clips";

// The server's cap on one file when the operator sets none
// (files.DefaultMaxAttachmentBytes). A default, not a limit: the cap in
// force is GetInstanceStatus max_upload_bytes, which may be lower or
// higher, and this stands in only until the server answers.
export const DEFAULT_MAX_ATTACHMENT_BYTES = 500 * 1024 * 1024;
// SendMessage.attachment_ids takes at most this many.
export const MAX_ATTACHMENTS = 10;
// The server admits this many uploads per account at once
// (files.MaxInflightUploads) and refuses the next; a message may carry
// ten, so the rest wait their turn.
export const MAX_PARALLEL_UPLOADS = 3;

// What POST /files/upload answers with: an unclaimed file, sent by id.
export type UploadedFile = {
  id: string;
  name: string;
  contentType: string;
  size: number;
};

// A queue of upload slots: the function it returns runs its task once a
// slot is free, and frees it when the task settles. One per app, so
// every composer's uploads share it. An aborted signal takes a task
// still waiting out of the queue at once, rejecting with the signal's
// reason, so a file removed before its turn is let go of then and not
// when a slot opens; the task itself is never run. A task already
// running is the task's own to end.
export function uploadSlots(max: number = MAX_PARALLEL_UPLOADS) {
  let running = 0;
  const waiting: (() => void)[] = [];
  const aborted = (signal: AbortSignal) =>
    signal.reason ?? new Error("The upload was cancelled");
  return async function withUploadSlot<T>(
    task: () => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    if (signal?.aborted) throw aborted(signal);
    if (running >= max) {
      await new Promise<void>((next, leave) => {
        const turn = () => {
          signal?.removeEventListener("abort", onAbort);
          next();
        };
        const onAbort = () => {
          const place = waiting.indexOf(turn);
          if (place >= 0) waiting.splice(place, 1);
          leave(signal ? aborted(signal) : undefined);
        };
        waiting.push(turn);
        signal?.addEventListener("abort", onAbort, { once: true });
      });
    }
    running++;
    try {
      return await task();
    } finally {
      running--;
      waiting.shift()?.();
    }
  };
}

// A refused send puts its files back in the composer, ahead of any added
// while the request was in flight, and none twice.
export function restoreFiles<Item extends { key: string }>(
  sent: Item[],
  addedSince: Item[],
): Item[] {
  const restored = new Set(sent.map((file) => file.key));
  return [...sent, ...addedSince.filter((file) => !restored.has(file.key))];
}

// What a send takes from the composer and what it leaves there. A file
// whose upload failed goes with the send, to be dropped; one whose file
// is still held to try again stays where it is.
export function splitForSend<Item extends { error?: string; file?: unknown }>(
  items: Item[],
): { sent: Item[]; kept: Item[] } {
  const held = (item: Item) => !!item.error && item.file !== undefined;
  return {
    sent: items.filter((item) => !held(item)),
    kept: items.filter(held),
  };
}

// Raster types the server will serve inline; everything else downloads.
export function isInlineImage(contentType: string): boolean {
  return ["image/png", "image/jpeg", "image/gif", "image/webp"].includes(
    contentType,
  );
}

// Media types the server serves inline for playback
export function isPlayableVideo(contentType: string): boolean {
  return ["video/mp4", "video/webm", "video/quicktime"].includes(contentType);
}

export function isPlayableAudio(contentType: string): boolean {
  return [
    "audio/mpeg",
    "audio/mp4",
    "audio/wave",
    "audio/ogg",
    "application/ogg",
  ].includes(contentType);
}

export function formatBytes(size: number | bigint): string {
  const bytes = Number(size);
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024)
    return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
  if (bytes < 1024 * 1024 * 1024)
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

// The cap on one file as the server words it: "500 MB" for whole
// megabytes, "2 GB" for whole gigabytes.
export function capText(bytes: number): string {
  const MIB = 1024 * 1024;
  if (bytes >= 1024 * MIB && bytes % (1024 * MIB) === 0)
    return `${bytes / (1024 * MIB)} GB`;
  return bytes % MIB === 0 ? `${bytes / MIB} MB` : formatBytes(bytes);
}

// How a received attachment is drawn, first match wins: a placeholder
// once expired, then a video, an audio player, an inline image, or a
// card for anything else.
export type AttachmentKind = "expired" | "video" | "audio" | "image" | "file";

export function attachmentKind(attachment: Attachment): AttachmentKind {
  if (attachment.expired) return "expired";
  if (isPlayableVideo(attachment.contentType)) return "video";
  if (isPlayableAudio(attachment.contentType)) return "audio";
  if (isInlineImage(attachment.contentType)) return "image";
  return "file";
}

// What a file is called where it is drawn: a clip by its kind and length
// ("Voice clip, 1:04"), anything else by its name.
export function attachmentLabel(attachment: Attachment): string {
  return clipLabel(attachment.clip, attachment.durationMs) || attachment.name;
}

// What a preview steps through: the images and videos of a message
// list, oldest first.
export function galleryMedia(messages: Message[]): Attachment[] {
  return messages.flatMap((message) =>
    message.attachments.filter((attachment) => {
      const kind = attachmentKind(attachment);
      return kind === "image" || kind === "video";
    }),
  );
}
