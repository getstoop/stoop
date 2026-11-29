import {
  MAX_ATTACHMENT_BYTES,
  type UploadedFile,
  uploadSlots,
} from "../core/attachments";
import { type ClipFields, clipFormFields } from "../core/clips";
import { filesClient } from "./clients";
import { serverUrl } from "./origin";

// Uploads: the picked file's bytes ride inside the Connect request; the
// server sniffs, caps, decodes, and re-encodes them, so nothing here
// trusts the file's name or type. Downloads are plain URLs the browser
// fetches with the session cookie.

// Mirrors the server's cap (internal/files). Checked here first so a
// 20 MB photo fails instantly instead of after a base64 round trip; the
// server enforces it regardless.
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

export const IMAGE_ACCEPT = "image/png,image/jpeg,image/gif,image/webp";

export { filesClient };

// A path, not an absolute URL: it lands in src and href attributes on
// the page the server itself served, and the browser suite reads it
// back that way.
export function fileUrl(fileId: string, inviteCode?: string): string {
  const path = `/files/${encodeURIComponent(fileId)}`;
  return inviteCode ? `${path}?invite=${encodeURIComponent(inviteCode)}` : path;
}

// Reads a picked file into bytes for the upload RPC, refusing oversize
// files before any work is done.
export async function readImageFile(file: File): Promise<Uint8Array> {
  if (file.size > MAX_IMAGE_BYTES) {
    throw new Error(
      `Image must be ${MAX_IMAGE_BYTES / (1024 * 1024)} MB or smaller`,
    );
  }
  return new Uint8Array(await file.arrayBuffer());
}

// ---- Message attachments (STOOP-42) ----

// The limits, the upload-slot queue and the display helpers are shared
// with the phone app (core/attachments).
export {
  formatBytes,
  isInlineImage,
  isPlayableAudio,
  isPlayableVideo,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS,
  MAX_PARALLEL_UPLOADS,
  type UploadedFile,
} from "../core/attachments";

const withUploadSlot = uploadSlots();

// Uploads one file for a channel as a multipart form. A recording made
// in the composer says so in the form's clip fields. Aborting the
// signal ends the upload at once, in flight or still waiting its turn
// in the queue, and rejects with the signal's reason (an AbortError).
export async function uploadAttachment(
  channelId: string,
  file: File,
  maxBytes: number = MAX_ATTACHMENT_BYTES,
  { clip, signal }: { clip?: ClipFields; signal?: AbortSignal } = {},
): Promise<UploadedFile> {
  if (file.size > maxBytes) {
    throw new Error(`File must be ${maxBytes >> 20} MB or smaller`);
  }
  if (file.size === 0) {
    throw new Error("The file is empty");
  }
  const form = new FormData();
  form.append("channel_id", channelId);
  if (clip) {
    for (const [name, value] of Object.entries(clipFormFields(clip))) {
      form.append(name, value);
    }
  }
  form.append("file", file, file.name);
  const res = await withUploadSlot(
    () =>
      fetch(serverUrl("/files/upload"), {
        method: "POST",
        body: form,
        credentials: "include",
        signal,
      }),
    signal,
  );
  if (!res.ok) {
    let message = `upload failed (${res.status})`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body.error) message = body.error;
    } catch {
      // not JSON; keep the status message
    }
    throw new Error(message);
  }
  return (await res.json()) as UploadedFile;
}
