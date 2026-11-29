import { base64, reduceWaveform } from "@stoop/core/clips";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The multipart request itself is React Native's (api/fetch); here it is
// caught with the form it was handed.
const sent: { url: string; form: FormData; headers: Record<string, string> }[] = [];
let answer = { status: 200, body: JSON.stringify({ id: "file-1", name: "a.m4a", contentType: "audio/mp4", size: 3 }) };

// A chunked upload's requests, as Expo's fetch would be handed them, and
// the server that answers: it keeps the bytes of one upload.
type Asked = {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: string | Uint8Array;
  signal?: AbortSignal;
};
const asked: Asked[] = [];
const server = {
  size: 0,
  kept: [] as number[],
  // Leaves requests unanswered until their signal ends them: all of
  // them, or this many parts.
  silent: false,
  lostParts: 0,
};
function serve(request: Asked): { status: number; body?: unknown } {
  const done = () => ({ id: "file-9", name: "big.mov", contentType: "video/quicktime", size: server.size });
  if (request.method === "POST") {
    server.size = (JSON.parse(request.body as string) as { size: number }).size;
    server.kept = [];
    return { status: 201, body: { id: "up-1", received: 0 } };
  }
  if (request.method === "GET") {
    const received = server.kept.length;
    return { status: 200, body: { received, size: server.size, file: received === server.size ? done() : undefined } };
  }
  if (request.method === "DELETE") return { status: 204 };
  const offset = Number(new URL(request.url).searchParams.get("offset"));
  if (offset !== server.kept.length) return { status: 409, body: { received: server.kept.length } };
  server.kept.push(...(request.body as Uint8Array));
  if (server.kept.length === server.size) return { status: 201, body: done() };
  return { status: 200, body: { received: server.kept.length } };
}
vi.mock("./fetch", () => ({
  uploadWithoutCookies: vi.fn(async (url: string, form: FormData, headers: Record<string, string>) => {
    sent.push({ url, form, headers });
    return answer;
  }),
  fetchWithoutCookies: vi.fn((url: string, init: Omit<Asked, "url">) => {
    const request = { ...init, url };
    asked.push(request);
    if (server.silent || (request.method === "PUT" && server.lostParts-- > 0)) {
      return new Promise((_, reject) => {
        request.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      });
    }
    const { status, body } = serve(request);
    return Promise.resolve({
      status,
      json: async () => {
        if (body === undefined) throw new Error("no body");
        return body;
      },
    });
  }),
}));

// The files on the phone, by uri, and every handle opened on one.
const disk = new Map<string, Uint8Array>();
const handles: { uri: string; closed: boolean }[] = [];
const reads: { start: number; length: number }[] = [];
let readFails = false;
vi.mock("expo-file-system", () => {
  class File {
    constructor(public uri: string) {}
    get exists() {
      return disk.has(this.uri);
    }
    get size() {
      return disk.get(this.uri)?.byteLength ?? 0;
    }
    open() {
      const bytes = disk.get(this.uri);
      if (!bytes) throw new Error("no such file");
      const state = { uri: this.uri, closed: false };
      handles.push(state);
      return {
        offset: 0,
        async readBytes(length: number) {
          if (readFails) throw new Error("read failed");
          reads.push({ start: this.offset, length });
          return bytes.slice(this.offset, this.offset + length);
        },
        close() {
          state.closed = true;
        },
      };
    }
  }
  return { File, FileMode: { ReadOnly: "r" } };
});

const { cancelUpload, PART_DEADLINE_MS, REQUEST_DEADLINE_MS, readPart, uploadAttachment, uploadRequests } =
  await import("./files");

const file = { uri: "file:///cache/a.m4a", name: "a.m4a", type: "audio/mp4" };
// Twenty bytes, 0 to 19: three parts of eight at most.
const big = { uri: "file:///cache/big.mov", name: "big.mov", type: "video/quicktime", size: 20 };
const PART = 8;

beforeEach(() => {
  sent.length = 0;
  asked.length = 0;
  handles.length = 0;
  reads.length = 0;
  readFails = false;
  server.silent = false;
  server.lostParts = 0;
  server.size = 0;
  server.kept = [];
  disk.clear();
  disk.set(big.uri, Uint8Array.from({ length: 20 }, (_, index) => index));
  answer = { status: 200, body: JSON.stringify({ id: "file-1", name: "a.m4a", contentType: "audio/mp4", size: 3 }) };
});

describe("uploadAttachment", () => {
  it("posts the channel and the file under the session's token", async () => {
    const uploaded = await uploadAttachment("https://stoop.example", "token", "channel-1", file);
    expect(uploaded.id).toBe("file-1");
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toBe("https://stoop.example/files/upload");
    expect(sent[0].headers).toEqual({ Authorization: "Bearer token" });
    expect(sent[0].form.get("channel_id")).toBe("channel-1");
    // The name as it is, for the server to use in place of the part's
    // filename, which React Native percent-encodes.
    expect(sent[0].form.get("name")).toBe("a.m4a");
    expect(sent[0].form.has("file")).toBe(true);
  });

  it("sends no clip fields for a picked file", async () => {
    await uploadAttachment("https://stoop.example", "token", "channel-1", file);
    expect(sent[0].form.has("clip")).toBe(false);
    expect(sent[0].form.has("duration_ms")).toBe(false);
    expect(sent[0].form.has("waveform")).toBe(false);
  });

  it("says a recorded clip is one, with its length and its bars", async () => {
    const waveform = reduceWaveform([0.2, 1, 0.4]);
    await uploadAttachment("https://stoop.example", "token", "channel-1", {
      ...file,
      clip: { kind: "voice", durationMs: 4234.6, waveform },
    });
    expect(sent[0].form.get("clip")).toBe("voice");
    expect(sent[0].form.get("duration_ms")).toBe("4235");
    expect(sent[0].form.get("waveform")).toBe(base64(waveform));
  });

  it("names a file with spaces and other letters as it is", async () => {
    const name = "Voice clip 2026-11-29 00.36 – café 100%.m4a";
    await uploadAttachment("https://stoop.example", "token", "channel-1", { ...file, name });
    expect(sent[0].form.get("name")).toBe(name);
  });

  it("fails in the server's words", async () => {
    answer = { status: 400, body: JSON.stringify({ error: "waveform must be 64 bytes" }) };
    await expect(uploadAttachment("https://stoop.example", "token", "channel-1", file)).rejects.toThrow(
      "waveform must be 64 bytes",
    );
    answer = { status: 502, body: "Bad Gateway" };
    await expect(uploadAttachment("https://stoop.example", "token", "channel-1", file)).rejects.toThrow(
      "Upload failed (502)",
    );
  });
});

describe("uploadAttachment, the path it picks", () => {
  const upload = (local: typeof file & { size?: number }, partBytes?: number) =>
    uploadAttachment("https://stoop.example", "token", "channel-1", local, { partBytes });

  it("sends any file as the single request to a server with no part size", async () => {
    await upload(big);
    await upload(big, 0);
    expect(sent).toHaveLength(2);
    expect(asked).toHaveLength(0);
    expect(handles).toHaveLength(0);
  });

  it("sends a file no larger than one part as the single request", async () => {
    await upload({ ...big, size: PART }, PART);
    await upload({ ...big, size: 1 }, PART);
    expect(sent).toHaveLength(2);
    expect(asked).toHaveLength(0);
  });

  it("sends a larger file in parts", async () => {
    const uploaded = await upload(big, PART);
    expect(uploaded.id).toBe("file-9");
    expect(sent).toHaveLength(0);
    expect(asked.map((request) => request.method)).toEqual(["POST", "PUT", "PUT", "PUT"]);
  });

  it("reads the size from the file when the picker gave none", async () => {
    await upload({ ...big, size: undefined }, PART);
    expect(sent).toHaveLength(0);
    expect(JSON.parse(asked[0].body as string).size).toBe(20);
    // Not from a small one either, which stays the single request.
    disk.set(file.uri, Uint8Array.from([1, 2, 3]));
    await upload(file, PART);
    expect(sent).toHaveLength(1);
  });

  it("sends a file it can't measure as the single request, for the server to judge", async () => {
    await upload({ ...big, uri: "file:///cache/gone.mov", size: undefined }, PART);
    expect(sent).toHaveLength(1);
    expect(asked).toHaveLength(0);
  });
});

describe("uploadAttachment, in parts", () => {
  it("starts the upload with the name and the size, then sends each part from the file", async () => {
    const progress: number[] = [];
    const started: string[] = [];
    await uploadAttachment("https://stoop.example", "token", "channel-1", big, {
      partBytes: PART,
      onStarted: (uploadId) => started.push(uploadId),
      onProgress: (fraction) => progress.push(fraction),
    });
    expect(asked[0].url).toBe("https://stoop.example/files/uploads");
    expect(asked[0].headers).toEqual({ Authorization: "Bearer token", "Content-Type": "application/json" });
    expect(JSON.parse(asked[0].body as string)).toEqual({ channelId: "channel-1", name: "big.mov", size: 20 });
    expect(asked.slice(1).map((request) => request.url)).toEqual([
      "https://stoop.example/files/uploads/up-1?offset=0",
      "https://stoop.example/files/uploads/up-1?offset=8",
      "https://stoop.example/files/uploads/up-1?offset=16",
    ]);
    // A part's body is the bytes themselves, under the token alone.
    expect(asked[1].headers).toEqual({ Authorization: "Bearer token" });
    expect(asked[1].body).toBeInstanceOf(Uint8Array);
    expect(asked.slice(1).map((request) => (request.body as Uint8Array).byteLength)).toEqual([8, 8, 4]);
    expect(server.kept).toEqual([...disk.get(big.uri)!]);
    expect(reads).toEqual([
      { start: 0, length: 8 },
      { start: 8, length: 8 },
      { start: 16, length: 4 },
    ]);
    // One handle a part, each closed.
    expect(handles).toHaveLength(3);
    expect(handles.every((handle) => handle.closed)).toBe(true);
    expect(started).toEqual(["up-1"]);
    expect(progress).toEqual([0, 0.4, 0.8, 1]);
  });

  it("asks the engine to let go of the parts sent, before each read", async () => {
    const collect = vi.fn(() => {
      // Nothing of the part to come has been read yet.
      expect(reads).toHaveLength(collect.mock.calls.length - 1);
    });
    vi.stubGlobal("gc", collect);
    try {
      await uploadAttachment("https://stoop.example", "token", "channel-1", big, { partBytes: PART });
      expect(collect).toHaveBeenCalledTimes(3);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("names a file with spaces and other letters as it is, in the JSON", async () => {
    const name = "Street fair – café 100%.mov";
    await uploadAttachment("https://stoop.example", "token", "channel-1", { ...big, name }, { partBytes: PART });
    expect(JSON.parse(asked[0].body as string).name).toBe(name);
  });

  it("says a recorded clip is one as it starts", async () => {
    const waveform = reduceWaveform([0.2, 1, 0.4]);
    await uploadAttachment(
      "https://stoop.example",
      "token",
      "channel-1",
      { ...big, clip: { kind: "voice", durationMs: 4234.6, waveform } },
      { partBytes: PART },
    );
    expect(JSON.parse(asked[0].body as string)).toMatchObject({
      clip: "voice",
      durationMs: 4235,
      waveform: base64(waveform),
    });
  });

  it("carries on with an upload that failed earlier, from the bytes the server kept", async () => {
    server.size = 20;
    server.kept = [...disk.get(big.uri)!.slice(0, 8)];
    const progress: number[] = [];
    const uploaded = await uploadAttachment("https://stoop.example", "token", "channel-1", big, {
      partBytes: PART,
      resumeId: "up-1",
      onProgress: (fraction) => progress.push(fraction),
    });
    expect(uploaded.id).toBe("file-9");
    expect(asked.map((request) => `${request.method} ${new URL(request.url).pathname}${new URL(request.url).search}`)).toEqual([
      "GET /files/uploads/up-1",
      "PUT /files/uploads/up-1?offset=8",
      "PUT /files/uploads/up-1?offset=16",
    ]);
    expect(reads[0]).toEqual({ start: 8, length: 8 });
    expect(progress).toEqual([0.4, 0.8, 1]);
  });

  it("fails when the file can no longer be read, its handle closed", async () => {
    readFails = true;
    await expect(
      uploadAttachment("https://stoop.example", "token", "channel-1", big, { partBytes: PART }),
    ).rejects.toThrow("The file could not be read");
    expect(handles).toHaveLength(1);
    expect(handles[0].closed).toBe(true);
  });

  it("stops and removes the upload from the server when its signal aborts", async () => {
    const stop = new AbortController();
    const reason = Object.assign(new Error("stopped"), { name: "AbortError" });
    await expect(
      uploadAttachment("https://stoop.example", "token", "channel-1", big, {
        partBytes: PART,
        signal: stop.signal,
        onProgress: (fraction) => {
          if (fraction > 0) stop.abort(reason);
        },
      }),
    ).rejects.toBe(reason);
    await vi.waitFor(() => expect(asked.at(-1)?.method).toBe("DELETE"));
    expect(asked.at(-1)?.url).toBe("https://stoop.example/files/uploads/up-1");
    expect(asked.filter((request) => request.method === "PUT")).toHaveLength(1);
  });
});

describe("readPart", () => {
  it("reads the bytes asked for, from where they start", async () => {
    expect([...(await readPart(big.uri, 5, 9))]).toEqual([5, 6, 7, 8]);
    expect(handles[0].closed).toBe(true);
  });

  it("says a file that has gone can't be read", async () => {
    await expect(readPart("file:///cache/gone.mov", 0, 8)).rejects.toThrow("The file could not be read");
  });

  it("refuses a file that gives fewer bytes than asked", async () => {
    await expect(readPart(big.uri, 16, 24)).rejects.toThrow("The file could not be read");
    expect(handles[0].closed).toBe(true);
  });
});

describe("uploadRequests", () => {
  const send = uploadRequests("https://stoop.example", "token");

  it("resolves with the status and the body of any answer", async () => {
    server.size = 20;
    expect(await send({ method: "GET", path: "/files/uploads/up-1" })).toEqual({
      status: 200,
      body: { received: 0, size: 20 },
    });
    // Out of place: a refusal is an answer too.
    expect(await send({ method: "PUT", path: "/files/uploads/up-1?offset=4", bytes: new Uint8Array(4) })).toEqual({
      status: 409,
      body: { received: 0 },
    });
    // No body at all.
    expect(await send({ method: "DELETE", path: "/files/uploads/up-1" })).toEqual({ status: 204 });
  });

  it("rejects a part that has had no answer by its deadline", async () => {
    vi.useFakeTimers();
    try {
      server.silent = true;
      let outcome = "waiting";
      send({ method: "PUT", path: "/files/uploads/up-1?offset=0", bytes: new Uint8Array(4) }).then(
        () => (outcome = "answered"),
        () => (outcome = "rejected"),
      );
      await vi.advanceTimersByTimeAsync(PART_DEADLINE_MS - 1);
      expect(outcome).toBe("waiting");
      await vi.advanceTimersByTimeAsync(1);
      expect(outcome).toBe("rejected");
      expect(asked[0].signal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("gives the requests around the parts a shorter deadline", async () => {
    vi.useFakeTimers();
    try {
      server.silent = true;
      let outcome = "waiting";
      send({ method: "GET", path: "/files/uploads/up-1" }).then(
        () => (outcome = "answered"),
        () => (outcome = "rejected"),
      );
      await vi.advanceTimersByTimeAsync(REQUEST_DEADLINE_MS);
      expect(outcome).toBe("rejected");
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects when the request's signal ends it", async () => {
    server.silent = true;
    const stop = new AbortController();
    const request = send({ method: "GET", path: "/files/uploads/up-1", signal: stop.signal });
    stop.abort();
    await expect(request).rejects.toThrow();
  });

  it("carries on after a part that timed out, from what the server kept", async () => {
    vi.useFakeTimers();
    try {
      // The first part gets no answer; everything after it does.
      server.lostParts = 1;
      const reconnecting = vi.fn();
      const upload = uploadAttachment("https://stoop.example", "token", "channel-1", big, {
        partBytes: PART,
        onReconnecting: reconnecting,
      });
      await vi.advanceTimersByTimeAsync(PART_DEADLINE_MS + 60_000);
      expect((await upload).id).toBe("file-9");
      expect(reconnecting).toHaveBeenCalledTimes(1);
      expect(server.kept).toEqual([...disk.get(big.uri)!]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("cancelUpload", () => {
  it("removes the upload from the server", async () => {
    await cancelUpload("https://stoop.example", "token", "up 1");
    expect(asked).toHaveLength(1);
    expect(asked[0].method).toBe("DELETE");
    expect(asked[0].url).toBe("https://stoop.example/files/uploads/up%201");
    expect(asked[0].headers).toEqual({ Authorization: "Bearer token" });
  });
});
