import { type UploadedFile, uploadSlots } from "@stoop/core/attachments";
import {
  cancelChunkedUpload,
  chunkedUpload,
  type SendUploadRequest,
  type UploadAnswer,
} from "@stoop/core/chunkedUpload";
import { type ClipFields, clipFormFields } from "@stoop/core/clips";
import { File, FileMode } from "expo-file-system";
import { fetchWithoutCookies, uploadWithoutCookies } from "./fetch";

// A message's files, uploaded as they are picked, under the session's
// bearer token; the answer is an unclaimed file that SendMessage claims
// by id. There are two paths, and the server and the file's size pick
// between them (docs/architecture/files.md → Two upload paths, Chunked
// uploads).
//
// A file no larger than one part, and any file on a server that reports
// no part size (one from before chunked uploads), is POST /files/upload:
// a multipart form with the channel, the file's name and one file part.
// A clip recorded in the composer says so in the form's clip fields
// (core/clips clipFormFields). The file part is the file's local uri,
// read by React Native's networking (api/fetch uploadWithoutCookies), so
// the bytes never pass through JS: Android streams them from disk, iOS
// holds the built body in native memory while it sends.
//
// A larger file goes in parts through the loop web runs
// (core/chunkedUpload), which carries on from the bytes the server kept
// after a dropped connection. The loop is given the two functions below:
// one reads a part from the file's uri into a byte array (readPart), the
// other makes a request with Expo's fetch, which takes such an array as
// its body (uploadRequests). So one part is held in JS at a time,
// whatever the file's size.

// Where a file is fetched from, GET /files/<id>, with the session as a
// bearer token: one place, so expo-image's cache key and a download's
// address agree (api/downloads reuses what the image cache holds) and
// every picture drawn with the session goes into the cache sign-out
// clears. (An invite's space icon, drawn before sign-in with the invite's
// code, is the one picture from /files without it.)
export const fileUrl = (origin: string, fileId: string) => `${origin}/files/${fileId}`;

export const fileHeaders = (token: string) => ({ Authorization: `Bearer ${token}` });

// A file to draw with expo-image, which caches it by this address.
export const fileSource = (origin: string, token: string, fileId: string) => ({
  uri: fileUrl(origin, fileId),
  headers: fileHeaders(token),
});

// A file on the phone, as a picker hands it over, with its size when
// the picker measured it; a recording made in the composer says what it
// is (`clip`).
export type LocalFile = { uri: string; name: string; type: string; size?: number; clip?: ClipFields };

// What a caller may ask of an upload beyond the file. All but the signal
// only matter to a file sent in parts.
export type UploadOptions = {
  // Ends the upload, and for one in parts removes it from the server.
  signal?: AbortSignal;
  // The server's part size (GetInstanceStatus.upload_part_bytes); 0 or
  // absent is a server that only takes the single request.
  partBytes?: number;
  // An upload that failed earlier, to carry on with.
  resumeId?: string;
  onStarted?: (uploadId: string) => void;
  // How much of the file the server holds, from 0 to 1.
  onProgress?: (fraction: number) => void;
  onReconnecting?: () => void;
};

// A part has this long to go up and be answered. Expo's fetch reports
// no upload progress, so there is no telling a stalled part from a slow
// one as the multipart request's idle watchdog does: 16 MiB in five
// minutes is an uplink of about 450 kbit/s. A part that misses it is a
// network failure to the loop, which asks the server what it kept and
// carries on. The requests around the parts are small JSON.
export const PART_DEADLINE_MS = 5 * 60_000;
export const REQUEST_DEADLINE_MS = 30_000;

// The file's size when no picker measured it, or nothing when it can't
// be read.
function measuredSize(uri: string): number | undefined {
  try {
    const file = new File(uri);
    return file.exists ? file.size : undefined;
  } catch {
    return undefined;
  }
}

// Bytes [start, end) of the file at the uri. The handle is opened for
// the one read and closed whatever comes of it. A file that can't be
// opened or read, or gives fewer bytes than asked, has changed or gone
// since it was picked: said plainly, the platform's own words being no
// use to a person.
export async function readPart(uri: string, start: number, end: number): Promise<Uint8Array<ArrayBuffer>> {
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    const handle = new File(uri).open(FileMode.ReadOnly);
    try {
      handle.offset = start;
      bytes = await handle.readBytes(end - start);
    } finally {
      handle.close();
    }
  } catch {
    throw new Error(UNREADABLE);
  }
  if (bytes.byteLength !== end - start) throw new Error(UNREADABLE);
  return bytes;
}

const UNREADABLE = "The file could not be read";

// Expo's fetch keeps a request's body in native memory until the JS
// object behind the request is garbage collected, and the engine, which
// sees only that small object, is in no hurry to: without this the parts
// already sent pile up there, on Android in a Java heap of 256 MB, where
// after some hundreds of megabytes a part fails to be read. So Hermes is
// asked to collect before each part is read, when nothing holds the part
// before it any more. An engine without `gc` just carries on.
function releaseSentParts() {
  (globalThis as { gc?: () => void }).gc?.();
}

// The loop's requests to one server: any answer resolves with its
// status, and no answer rejects, whether the network failed, the
// request's signal ended it or it ran past its deadline.
export function uploadRequests(origin: string, token: string): SendUploadRequest<Uint8Array<ArrayBuffer>> {
  return async (request) => {
    const ending = new AbortController();
    const end = () => ending.abort();
    if (request.signal?.aborted) end();
    request.signal?.addEventListener("abort", end);
    const deadline = setTimeout(end, request.bytes ? PART_DEADLINE_MS : REQUEST_DEADLINE_MS);
    try {
      const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
      if (request.json !== undefined) headers["Content-Type"] = "application/json";
      const response = await fetchWithoutCookies(`${origin}${request.path}`, {
        method: request.method,
        headers,
        body: request.json === undefined ? request.bytes : JSON.stringify(request.json),
        signal: ending.signal,
      });
      const answer: UploadAnswer = { status: response.status };
      try {
        answer.body = await response.json();
      } catch {
        // No body, or not JSON. One cut short by the deadline is no
        // answer at all.
        if (ending.signal.aborted) throw new Error("The upload timed out");
      }
      return answer;
    } finally {
      clearTimeout(deadline);
      request.signal?.removeEventListener("abort", end);
    }
  };
}

// Removes an unfinished upload nothing is sending any more: a failed one
// whose item was taken away. Never rejects.
export function cancelUpload(origin: string, token: string, uploadId: string): Promise<void> {
  return cancelChunkedUpload(uploadRequests(origin, token), uploadId);
}

// One queue for the app: the server's allowance is per account, and a
// thread's composer and the channel's upload as the same person. An
// upload stopped (signal) while it waits for a slot never starts: it
// still waits its turn, then gives the slot straight back. One stopped
// while running gives its slot back as it ends.
const withUploadSlot = uploadSlots();

// Uploads one file for a channel, by whichever path its size and the
// server's part size call for. Either way it holds one upload slot
// throughout. The loop needs the size before it starts, so one no picker
// gave is read from the file; a file that can't be measured goes as the
// single request, for the server to judge.
export async function uploadAttachment(
  origin: string,
  token: string,
  channelId: string,
  file: LocalFile,
  options: UploadOptions = {},
): Promise<UploadedFile> {
  const { signal, partBytes = 0 } = options;
  const size = partBytes > 0 ? (file.size ?? measuredSize(file.uri)) : undefined;
  if (size !== undefined && size > partBytes) {
    return withUploadSlot(() =>
      chunkedUpload({
        channelId,
        // In the JSON, where a name arrives as it is.
        name: file.name,
        size,
        clip: file.clip,
        partBytes,
        read: (start, end) => {
          releaseSentParts();
          return readPart(file.uri, start, end);
        },
        send: uploadRequests(origin, token),
        signal,
        resumeId: options.resumeId,
        onStarted: options.onStarted,
        onProgress: (received) => options.onProgress?.(received / size),
        onReconnecting: options.onReconnecting,
      }),
    );
  }
  const form = new FormData();
  form.append("channel_id", channelId);
  // React Native writes the part's filename percent-encoded, and the
  // server stores a filename as given: the name goes as a field too.
  form.append("name", file.name);
  if (file.clip) {
    for (const [name, value] of Object.entries(clipFormFields(file.clip))) form.append(name, value);
  }
  // React Native's FormData takes a file part as its uri, name and type.
  form.append("file", { uri: file.uri, name: file.name, type: file.type } as unknown as Blob);
  const { status, body } = await withUploadSlot(() =>
    uploadWithoutCookies(`${origin}/files/upload`, form, { Authorization: `Bearer ${token}` }, signal),
  );
  if (status < 200 || status >= 300) {
    // The server's words when it gave them, as web shows them.
    let message = `Upload failed (${status})`;
    try {
      const refusal = JSON.parse(body) as { error?: string };
      if (refusal.error) message = refusal.error;
    } catch {
      // not JSON; keep the status
    }
    throw new Error(message);
  }
  return JSON.parse(body) as UploadedFile;
}
