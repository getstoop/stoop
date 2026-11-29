// A file sent as a run of parts into one unfinished upload on the
// server, which carries on from the last byte kept after a dropped
// connection (docs/architecture/files.md → Chunked uploads). Each app
// gives the loop two functions: read a range of the file, and make a
// request. Nothing here knows a browser from a phone.

import type { UploadedFile } from "./attachments";
import { type ClipFields, clipFormFields } from "./clips";

// One request of the upload: `json` is the body that starts one,
// `bytes` a part's, and neither for a status or a cancel.
export type UploadRequest<Bytes> = {
  method: "POST" | "PUT" | "GET" | "DELETE";
  // A server path, with its query: "/files/uploads/{id}?offset=0".
  path: string;
  json?: unknown;
  bytes?: Bytes;
  // Ends the request when the upload is cancelled. A cancel's own
  // request carries none.
  signal?: AbortSignal;
};

// What the server answered: its status, and its body when that was JSON.
export type UploadAnswer = { status: number; body?: unknown };

// Makes one request. It rejects when no answer came (the network failed,
// the connection was reset, the signal aborted) and resolves for any
// status.
export type SendUploadRequest<Bytes> = (
  request: UploadRequest<Bytes>,
) => Promise<UploadAnswer>;

// Bytes [start, end) of the file, in whatever form the app's request
// takes as a body.
export type ReadUploadBytes<Bytes> = (
  start: number,
  end: number,
) => Bytes | Promise<Bytes>;

export type ChunkedUpload<Bytes> = {
  channelId: string;
  name: string;
  size: number;
  clip?: ClipFields;
  // The most one part may carry (GetInstanceStatus.upload_part_bytes).
  partBytes: number;
  read: ReadUploadBytes<Bytes>;
  send: SendUploadRequest<Bytes>;
  // Aborting cancels the upload on the server and rejects with the
  // signal's reason.
  signal?: AbortSignal;
  // An upload that failed earlier, to carry on from the bytes the server
  // kept. One the server no longer has is started again.
  resumeId?: string;
  // The upload's id, once the server has one: what resumeId takes.
  onStarted?: (uploadId: string) => void;
  // How many bytes the server holds, after each answer that says so.
  onProgress?: (received: number) => void;
  // The connection dropped and the loop is waiting to try again. The
  // next onProgress ends it.
  onReconnecting?: () => void;
  // Waits; rejects with the signal's reason when it aborts. Tests pass
  // their own.
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
};

// Failures in a row, with no byte gained, before the upload gives up.
export const MAX_UPLOAD_FAILURES = 5;
// A part the server will not take yet (another request holds the upload
// or the account's upload slots) is waited out for at least this long
// with no byte gained. A part whose connection died holds both until
// the server's 30 s idle limit ends it, so this must outlast that.
export const MAX_BUSY_WAIT_MS = 40_000;
// The wait before trying again: 1 s, doubling, to this at most.
const MAX_BACKOFF_MS = 30_000;
// A whole file the server has not readied yet is asked about again this
// often, this many times.
const FINISHING_WAIT_MS = 1_000;
export const MAX_FINISHING_ASKS = 10;
// How long a cancel the server refused waits before its one more try.
const CANCEL_RETRY_MS = 1_000;

const FAILED = "upload failed";

export function uploadBackoffMs(failures: number): number {
  return Math.min(1_000 * 2 ** (failures - 1), MAX_BACKOFF_MS);
}

function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new Error("The upload was cancelled");
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((done, leave) => {
    if (signal?.aborted) {
      leave(abortReason(signal));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      leave(signal ? abortReason(signal) : undefined);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      done();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function uploadPath(uploadId: string): string {
  return `/files/uploads/${encodeURIComponent(uploadId)}`;
}

function field(body: unknown, name: string): unknown {
  return typeof body === "object" && body !== null
    ? (body as Record<string, unknown>)[name]
    : undefined;
}

// The count in an answer, when it could be read.
function receivedIn(body: unknown): number | undefined {
  const received = field(body, "received");
  return typeof received === "number" ? received : undefined;
}

// A refusal in the server's own words.
function refusal(answer: UploadAnswer): Error {
  const words = field(answer.body, "error");
  return new Error(
    typeof words === "string" && words
      ? words
      : `upload failed (${answer.status})`,
  );
}

// Worth another try: the request timed out, or something between here
// and the server answered for it. 507 is the server's own "storage full".
function passing(status: number): boolean {
  return status === 408 || (status >= 500 && status !== 507);
}

// Removes an unfinished upload from the server. Best effort: one the
// server refuses to cancel because a part is still being written is
// tried once more, one refused because it has finished is left alone,
// and whatever is left is the server's cleanup's. Never rejects.
export async function cancelChunkedUpload<Bytes>(
  send: SendUploadRequest<Bytes>,
  uploadId: string,
  sleep: (ms: number) => Promise<void> = wait,
): Promise<void> {
  const request: UploadRequest<Bytes> = {
    method: "DELETE",
    path: uploadPath(uploadId),
  };
  try {
    const answer = await send(request);
    if (answer.status !== 409) return;
    // 409 is also a file that finished: the status says which.
    const status = await send({ method: "GET", path: uploadPath(uploadId) });
    if (field(status.body, "file")) return;
    await sleep(CANCEL_RETRY_MS);
    await send(request);
  } catch {
    // Unreachable: the server removes it once it has sat idle.
  }
}

// Uploads the file in parts and resolves with what a multipart upload
// answers. It rejects with the server's words when the server refuses,
// with "upload failed" when the connection keeps failing, and with the
// signal's reason when aborted.
export async function chunkedUpload<Bytes>(
  upload: ChunkedUpload<Bytes>,
): Promise<UploadedFile> {
  const { size, partBytes, read, send, signal } = upload;
  const sleep = upload.sleep ?? wait;
  let uploadId = upload.resumeId;
  // Where the next part starts, and the most the server has ever held.
  let received = 0;
  let best = 0;
  let failures = 0;
  // Waits spent on a part the server would not take yet, and how long
  // they came to, since a byte was last gained.
  let busyWaits = 0;
  let busyWaited = 0;

  // An answer, or null when the request is worth making again.
  const ask = async (
    request: UploadRequest<Bytes>,
  ): Promise<UploadAnswer | null> => {
    let answer: UploadAnswer;
    try {
      answer = await send({ ...request, signal });
    } catch {
      if (signal?.aborted) throw abortReason(signal);
      return null;
    }
    if (signal?.aborted) throw abortReason(signal);
    return passing(answer.status) ? null : answer;
  };
  const failed = () => {
    failures++;
    if (failures >= MAX_UPLOAD_FAILURES) throw new Error(FAILED);
  };
  const progressed = (count: number) => {
    if (count > best) {
      best = count;
      failures = 0;
      busyWaits = 0;
      busyWaited = 0;
    }
    received = count;
    upload.onProgress?.(count);
  };
  // The upload's status: null when it could not be asked, "gone" when
  // the server has no such upload.
  const status = async (id: string): Promise<UploadAnswer | "gone" | null> => {
    const answer = await ask({ method: "GET", path: uploadPath(id) });
    if (answer === null) return null;
    if (answer.status === 404) return "gone";
    if (answer.status !== 200) throw refusal(answer);
    return answer;
  };
  // Takes a status answer: the file when there is one, else the count.
  const settle = (answer: UploadAnswer): UploadedFile | undefined => {
    const file = field(answer.body, "file");
    if (file) {
      upload.onProgress?.(size);
      return file as UploadedFile;
    }
    const count = receivedIn(answer.body);
    if (count === undefined) throw refusal(answer);
    progressed(count);
    return undefined;
  };
  // The wait before another try, longer each time. A failure counts
  // towards giving up; a busy server is given its own, longer, time.
  const pause = async (busy: boolean) => {
    let ms: number;
    if (busy) {
      if (busyWaited >= MAX_BUSY_WAIT_MS) throw new Error(FAILED);
      ms = uploadBackoffMs(++busyWaits);
      busyWaited += ms;
    } else {
      failed();
      ms = uploadBackoffMs(failures);
    }
    upload.onReconnecting?.();
    await sleep(ms, signal);
  };
  // After a failure, or a part the server would not take yet (busy):
  // wait, then ask where the server is. Returns the file when the upload
  // turns out to be finished, "gone" when the server no longer has it.
  const reconnect = async (
    id: string,
    busy = false,
  ): Promise<UploadedFile | "gone" | undefined> => {
    for (let waitingOnServer = busy; ; waitingOnServer = false) {
      await pause(waitingOnServer);
      const answer = await status(id);
      if (answer === null) continue;
      if (answer === "gone") return "gone";
      return settle(answer);
    }
  };
  // Every byte is there and the server is readying the file. Nothing
  // comes back when the server turns out to hold less after all.
  const finishing = async (id: string): Promise<UploadedFile | undefined> => {
    for (let asks = 0; asks < MAX_FINISHING_ASKS; asks++) {
      await sleep(FINISHING_WAIT_MS, signal);
      const answer = await status(id);
      if (answer === null) continue;
      if (answer === "gone") throw new Error("upload not found");
      const file = settle(answer);
      if (file || received < size) return file;
    }
    throw new Error(FAILED);
  };

  const run = async (): Promise<UploadedFile> => {
    if (signal?.aborted) throw abortReason(signal);
    if (uploadId) {
      const answer = await status(uploadId);
      const found =
        answer === null
          ? await reconnect(uploadId)
          : answer === "gone"
            ? answer
            : settle(answer);
      if (found === "gone") uploadId = undefined;
      else if (found) return found;
    }
    if (!uploadId) {
      const clip = upload.clip ? clipFormFields(upload.clip) : undefined;
      const answer = await ask({
        method: "POST",
        path: "/files/uploads",
        json: {
          channelId: upload.channelId,
          name: upload.name,
          size,
          clip: clip?.clip,
          durationMs: clip?.duration_ms ? Number(clip.duration_ms) : undefined,
          waveform: clip?.waveform,
        },
      });
      // Not tried again: an answer that was lost may have started one.
      if (answer === null) throw new Error(FAILED);
      const created = field(answer.body, "id");
      if (answer.status !== 201 || typeof created !== "string") {
        throw refusal(answer);
      }
      uploadId = created;
      upload.onStarted?.(created);
      progressed(0);
    }

    for (;;) {
      if (received >= size) {
        const file = await finishing(uploadId);
        if (file) return file;
        continue;
      }
      const bytes = await read(received, Math.min(received + partBytes, size));
      if (signal?.aborted) throw abortReason(signal);
      const answer = await ask({
        method: "PUT",
        path: `${uploadPath(uploadId)}?offset=${received}`,
        bytes,
      });
      if (answer?.status === 201) {
        upload.onProgress?.(size);
        return answer.body as UploadedFile;
      }
      const count = answer ? receivedIn(answer.body) : undefined;
      if (answer?.status === 200 && count !== undefined) {
        progressed(count);
        continue;
      }
      // 409 names the count the server holds: carry on from there.
      if (answer?.status === 409 && count !== undefined && count !== received) {
        if (count <= best) failed();
        progressed(count);
        continue;
      }
      // The server will not take the part yet: a 409 with our own count
      // is another request still holding the upload, and 429 is the
      // account's upload slots all taken. Both clear by themselves.
      const busy =
        answer?.status === 429 ||
        (answer?.status === 409 && count === received);
      // An early refusal is answered without the body being read, so a
      // 409 may arrive as a reset, or with nothing readable in it.
      if (busy || answer === null || [200, 409].includes(answer.status)) {
        const found = await reconnect(uploadId, busy);
        if (found === "gone") throw new Error("upload not found");
        if (found) return found;
        continue;
      }
      throw refusal(answer);
    }
  };

  try {
    return await run();
  } catch (err) {
    // Not waited for: the caller has let go of the file already.
    if (signal?.aborted && uploadId) {
      void cancelChunkedUpload(send, uploadId, (ms) => sleep(ms));
    }
    throw err;
  }
}
