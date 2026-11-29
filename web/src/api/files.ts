import {
  capText,
  DEFAULT_MAX_ATTACHMENT_BYTES,
  type UploadedFile,
  uploadSlots,
} from "../core/attachments";
import {
  cancelChunkedUpload,
  chunkedUpload,
  type SendUploadRequest,
} from "../core/chunkedUpload";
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
  capText,
  DEFAULT_MAX_ATTACHMENT_BYTES,
  formatBytes,
  isInlineImage,
  isPlayableAudio,
  isPlayableVideo,
  MAX_ATTACHMENTS,
  MAX_PARALLEL_UPLOADS,
  type UploadedFile,
} from "../core/attachments";

const withUploadSlot = uploadSlots();

// What a caller may ask of an upload beyond the file. The last four
// only matter to a file sent in parts.
export type UploadOptions = {
  clip?: ClipFields;
  signal?: AbortSignal;
  // The server's part size (GetInstanceStatus.upload_part_bytes); 0 or
  // absent is a server that only takes the single request.
  partBytes?: number;
  // An upload that failed earlier, to carry on with.
  resumeId?: string;
  onStarted?: (uploadId: string) => void;
  onProgress?: (received: number) => void;
  onReconnecting?: () => void;
};

// One request of a chunked upload. A cancel is let finish as the page
// goes.
const sendUploadRequest: SendUploadRequest<Blob> = async (request) => {
  const res = await fetch(serverUrl(request.path), {
    method: request.method,
    headers:
      request.json === undefined
        ? undefined
        : { "Content-Type": "application/json" },
    body:
      request.json === undefined ? request.bytes : JSON.stringify(request.json),
    credentials: "include",
    signal: request.signal,
    keepalive: request.method === "DELETE",
  });
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    // no body, or not JSON
  }
  return { status: res.status, body };
};

// Removes an unfinished upload nothing is sending any more: a failed
// one whose item was taken away.
export function cancelUpload(uploadId: string): Promise<void> {
  return cancelChunkedUpload(sendUploadRequest, uploadId);
}

// Uploads one file for a channel. A file no larger than one part, or
// any file on a server without chunked uploads, is one multipart form;
// a larger one goes in parts (core/chunkedUpload), which resume after a
// dropped connection. Either way it holds one upload slot throughout. A
// recording made in the composer says so in its clip fields. Aborting
// the signal ends the upload at once, in flight or still waiting its
// turn in the queue, and rejects with the signal's reason (an
// AbortError).
export async function uploadAttachment(
  channelId: string,
  file: File,
  maxBytes: number = DEFAULT_MAX_ATTACHMENT_BYTES,
  options: UploadOptions = {},
): Promise<UploadedFile> {
  if (file.size > maxBytes) {
    throw new Error(`File must be ${capText(maxBytes)} or smaller`);
  }
  if (file.size === 0) {
    throw new Error("The file is empty");
  }
  const { clip, signal, partBytes = 0 } = options;
  if (partBytes > 0 && file.size > partBytes) {
    return withUploadSlot(
      () =>
        chunkedUpload({
          channelId,
          name: file.name,
          size: file.size,
          clip,
          partBytes,
          read: (start, end) => file.slice(start, end),
          send: sendUploadRequest,
          signal,
          resumeId: options.resumeId,
          onStarted: options.onStarted,
          onProgress: options.onProgress,
          onReconnecting: options.onReconnecting,
        }),
      signal,
    );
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
