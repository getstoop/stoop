import { describe, expect, it, vi } from "vitest";
import {
  type ChunkedUpload,
  chunkedUpload,
  MAX_FINISHING_ASKS,
  MIN_GIVE_UP_MS,
  type UploadAnswer,
  type UploadRequest,
  uploadBackoffMs,
} from "./chunkedUpload";

// A server that holds one upload the way internal/files does: parts
// append at the count it holds, anything else is 409 with that count,
// and the part that completes the file answers with it.
type Fault = (
  request: UploadRequest<string>,
  server: FakeServer,
) => UploadAnswer | "drop" | undefined;

class FakeServer {
  uploadId: string | undefined;
  size = 0;
  stored = "";
  // Requests as "METHOD path", in the order they arrived.
  log: string[] = [];
  created: unknown[] = [];
  // Asked before each request: an answer to give in its place, "drop" to
  // fail the connection, or nothing to answer as the server would.
  faults: Fault[] = [];
  // Every byte is in, but the row is not readied for this many asks.
  finishingAsks = 0;
  // Milliseconds the client has spent waiting.
  clock = 0;
  private ids = 0;

  send = async (request: UploadRequest<string>): Promise<UploadAnswer> => {
    this.log.push(`${request.method} ${request.path}`);
    if (request.signal?.aborted) throw request.signal.reason;
    const fault = this.faults.shift()?.(request, this);
    if (fault === "drop") throw new TypeError("Failed to fetch");
    return fault ?? this.answer(request);
  };

  private file() {
    return {
      id: this.uploadId,
      name: "big.bin",
      contentType: "application/octet-stream",
      size: this.size,
    };
  }

  answer(request: UploadRequest<string>): UploadAnswer {
    if (request.method === "POST") {
      this.created.push(request.json);
      this.uploadId = `up${++this.ids}`;
      this.size = (request.json as { size: number }).size;
      this.stored = "";
      return { status: 201, body: { id: this.uploadId, received: 0 } };
    }
    const [path, query] = request.path.split("?");
    if (path !== `/files/uploads/${this.uploadId}`) {
      return { status: 404, body: { error: "upload not found" } };
    }
    const received = this.stored.length;
    if (request.method === "DELETE") {
      this.uploadId = undefined;
      return { status: 204 };
    }
    if (request.method === "GET") {
      if (received < this.size) {
        return { status: 200, body: { received, size: this.size } };
      }
      if (this.finishingAsks-- > 0) {
        return { status: 200, body: { received, size: this.size } };
      }
      return {
        status: 200,
        body: { received, size: this.size, file: this.file() },
      };
    }
    const offset = Number(new URLSearchParams(query).get("offset"));
    if (offset !== received) {
      return { status: 409, body: { error: "offset", received } };
    }
    this.stored += request.bytes ?? "";
    return this.stored.length === this.size
      ? { status: 201, body: this.file() }
      : { status: 200, body: { received: this.stored.length } };
  }
}

const CONTENT = "abcdefghij"; // ten bytes, sent four at a time

function harness(overrides: Partial<ChunkedUpload<string>> = {}) {
  const server = new FakeServer();
  const progress: (number | "reconnecting")[] = [];
  const waits: number[] = [];
  const started: string[] = [];
  const upload: ChunkedUpload<string> = {
    channelId: "ch",
    name: "big.bin",
    size: CONTENT.length,
    partBytes: 4,
    read: (start, end) => CONTENT.slice(start, end),
    send: server.send,
    onStarted: (uploadId) => started.push(uploadId),
    onProgress: (received) => progress.push(received),
    onReconnecting: () => progress.push("reconnecting"),
    sleep: async (ms) => {
      waits.push(ms);
      server.clock += ms;
    },
    ...overrides,
  };
  return { server, progress, waits, started, upload };
}

const drop: Fault = () => "drop";
// The part reaches the disk and its answer is lost.
const storeThenDrop: Fault = (request, server) => {
  server.answer(request);
  return "drop";
};

describe("chunkedUpload", () => {
  it("creates the upload, sends the parts in order and reports each", async () => {
    const { server, progress, started, upload } = harness();
    const file = await chunkedUpload(upload);
    expect(file).toEqual({
      id: "up1",
      name: "big.bin",
      contentType: "application/octet-stream",
      size: 10,
    });
    expect(server.log).toEqual([
      "POST /files/uploads",
      "PUT /files/uploads/up1?offset=0",
      "PUT /files/uploads/up1?offset=4",
      "PUT /files/uploads/up1?offset=8",
    ]);
    expect(server.stored).toBe(CONTENT);
    expect(server.created).toEqual([
      { channelId: "ch", name: "big.bin", size: 10 },
    ]);
    expect(progress).toEqual([0, 4, 8, 10]);
    expect(started).toEqual(["up1"]);
  });

  it("names a clip's fields when it starts the upload", async () => {
    const { server, upload } = harness({
      clip: { kind: "camera", durationMs: 1500.4 },
    });
    await chunkedUpload(upload);
    expect(server.created).toEqual([
      {
        channelId: "ch",
        name: "big.bin",
        size: 10,
        clip: "camera",
        durationMs: 1500,
      },
    ]);
  });

  it("asks for the offset after a dropped part and carries on", async () => {
    const { server, progress, waits, upload } = harness();
    server.faults = [() => undefined, () => undefined, drop];
    await chunkedUpload(upload);
    expect(server.log).toEqual([
      "POST /files/uploads",
      "PUT /files/uploads/up1?offset=0",
      "PUT /files/uploads/up1?offset=4",
      "GET /files/uploads/up1",
      "PUT /files/uploads/up1?offset=4",
      "PUT /files/uploads/up1?offset=8",
    ]);
    expect(waits).toEqual([1000]);
    expect(progress).toEqual([0, 4, "reconnecting", 4, 8, 10]);
    expect(server.stored).toBe(CONTENT);
  });

  it("sends from where a part broke off, not from its start", async () => {
    const { server, upload } = harness();
    server.faults = [
      () => undefined,
      (_request, fake) => {
        fake.stored += "ab"; // half of the part reached the disk
        return "drop";
      },
    ];
    await chunkedUpload(upload);
    expect(server.log.slice(2)).toEqual([
      "GET /files/uploads/up1",
      "PUT /files/uploads/up1?offset=2",
      "PUT /files/uploads/up1?offset=6",
    ]);
    expect(server.stored).toBe(CONTENT);
  });

  it("takes the finished file from the status when the last answer is lost", async () => {
    const { server, progress, upload } = harness({ partBytes: 10 });
    server.faults = [() => undefined, storeThenDrop];
    const file = await chunkedUpload(upload);
    expect(file.id).toBe("up1");
    expect(server.log).toEqual([
      "POST /files/uploads",
      "PUT /files/uploads/up1?offset=0",
      "GET /files/uploads/up1",
    ]);
    expect(progress).toEqual([0, "reconnecting", 10]);
  });

  it("treats 408 and a proxy's 502 as a dropped connection", async () => {
    const { server, waits, upload } = harness();
    const pass: Fault = () => undefined;
    server.faults = [
      pass,
      pass, // the first part
      () => ({ status: 408, body: { error: "the upload stopped arriving" } }),
      pass, // the status request
      pass, // the second part
      () => ({ status: 502 }),
    ];
    await chunkedUpload(upload);
    // A byte was gained between the two, so the second wait starts over.
    expect(waits).toEqual([1000, 1000]);
    expect(server.stored).toBe(CONTENT);
  });

  it("waits longer after each failure in a row", async () => {
    const { server, waits, upload } = harness();
    // The part fails, then the status request fails three times.
    server.faults = [() => undefined, drop, drop, drop, drop];
    await chunkedUpload(upload);
    expect(waits).toEqual([1000, 2000, 4000, 8000]);
    expect(server.stored).toBe(CONTENT);
  });

  it("caps the wait at thirty seconds", () => {
    expect([1, 2, 3, 5, 6, 12].map(uploadBackoffMs)).toEqual([
      1000, 2000, 4000, 16000, 30000, 30000,
    ]);
  });

  it("gives up after failures in a row with no byte gained, past the wait", async () => {
    const { server, progress, waits, upload } = harness();
    server.faults = [() => undefined, () => undefined];
    const dropping = { ...upload };
    dropping.send = async (request) => {
      // The first part lands; every part after it is dropped.
      if (request.method === "PUT" && server.stored.length > 0) {
        server.log.push(`${request.method} ${request.path}`);
        throw new TypeError("Failed to fetch");
      }
      return server.send(request);
    };
    await expect(chunkedUpload(dropping)).rejects.toThrow("upload failed");
    // More than five, because five take less than the server needs to
    // let go of a part whose connection died.
    expect(waits).toEqual([1000, 2000, 4000, 8000, 16000, 30000]);
    expect(server.log.filter((line) => line.startsWith("PUT"))).toHaveLength(8);
    expect(progress.at(-1)).toBe(4);
    // Kept for a retry: nothing cancels it.
    expect(server.uploadId).toBe("up1");
  });

  it("starts the count again once a byte is gained", async () => {
    const { server, upload } = harness({ partBytes: 1 });
    // Four failures before every byte: never five in a row.
    const dropping = { ...upload };
    let dropsLeft = 4;
    dropping.send = async (request) => {
      if (request.method === "PUT" && dropsLeft > 0) {
        dropsLeft--;
        throw new TypeError("Failed to fetch");
      }
      if (request.method === "PUT") dropsLeft = 4;
      return server.send(request);
    };
    await chunkedUpload(dropping);
    expect(server.stored).toBe(CONTENT);
  });

  it("realigns on a 409 that says where the server is", async () => {
    const { server, progress, waits, upload } = harness();
    // The first part landed and its answer was lost in a way that left
    // the client behind: it sends from 0 again.
    server.faults = [
      () => undefined,
      (request, fake) => {
        fake.answer(request);
        return fake.answer(request); // the resend: 409 with received 4
      },
    ];
    await chunkedUpload(upload);
    expect(server.log).toEqual([
      "POST /files/uploads",
      "PUT /files/uploads/up1?offset=0",
      "PUT /files/uploads/up1?offset=4",
      "PUT /files/uploads/up1?offset=8",
    ]);
    expect(waits).toEqual([]);
    expect(progress).toEqual([0, 4, 8, 10]);
  });

  it("asks for the offset on a 409 whose body could not be read", async () => {
    const { server, waits, upload } = harness();
    server.faults = [
      () => undefined,
      (request, fake) => {
        fake.answer(request);
        return { status: 409 };
      },
    ];
    await chunkedUpload(upload);
    expect(server.log.slice(1, 4)).toEqual([
      "PUT /files/uploads/up1?offset=0",
      "GET /files/uploads/up1",
      "PUT /files/uploads/up1?offset=4",
    ]);
    expect(waits).toEqual([1000]);
    expect(server.stored).toBe(CONTENT);
  });

  it("waits out another request that still holds the upload", async () => {
    const { server, waits, upload } = harness();
    const busy: Fault = () => ({
      status: 409,
      body: { error: "another request is writing this upload", received: 0 },
    });
    server.faults = [() => undefined, busy, () => undefined, busy];
    await chunkedUpload(upload);
    expect(waits).toEqual([1000, 2000]);
    expect(server.stored).toBe(CONTENT);
  });

  // A part whose connection died holds the upload's lock until the
  // server's 30 s idle limit ends it.
  const heldUntil =
    (releasedAt: number, answer: UploadAnswer | "drop"): Fault =>
    (request, fake) =>
      request.method === "PUT" && fake.clock < releasedAt ? answer : undefined;
  const lockHeld: UploadAnswer = {
    status: 409,
    body: { error: "another request is writing this upload", received: 4 },
  };
  const slotsTaken: UploadAnswer = {
    status: 429,
    body: { error: "too many uploads in progress" },
  };

  it.each([
    ["a lock held by a dropped part", lockHeld],
    ["upload slots held by dropped parts", slotsTaken],
    // Refused before the body was read: the client sees a reset...
    ["refusals that arrive as resets", "drop" as const],
    // ...or an answer with nothing readable in it.
    ["refusals that cannot be read", { status: 409 }],
  ])("outlasts %s for thirty seconds", async (_name, answer) => {
    const { server, progress, upload } = harness();
    const held = heldUntil(30_000, answer);
    // The first part lands, the second is dropped, and the server keeps
    // refusing the resend until it lets go of the dropped one.
    server.faults = [() => undefined, () => undefined, drop];
    const sending = { ...upload };
    sending.send = async (request) => {
      if (server.faults.length === 0) server.faults.push(held);
      return server.send(request);
    };
    const file = await chunkedUpload(sending);
    expect(file.id).toBe("up1");
    expect(server.stored).toBe(CONTENT);
    expect(server.clock).toBeGreaterThanOrEqual(30_000);
    expect(progress).toContain("reconnecting");
  });

  it.each([
    ["a lock", lockHeld],
    ["upload slots", slotsTaken],
  ])(
    "gives up on %s never released, in bounded time",
    async (_name, answer) => {
      const { server, upload } = harness();
      const held = heldUntil(Number.POSITIVE_INFINITY, answer);
      server.faults = [() => undefined, () => undefined];
      const sending = { ...upload };
      sending.send = async (request) => {
        if (server.faults.length === 0) server.faults.push(held);
        return server.send(request);
      };
      await expect(chunkedUpload(sending)).rejects.toThrow("upload failed");
      expect(server.clock).toBeGreaterThanOrEqual(MIN_GIVE_UP_MS);
      expect(server.clock).toBeLessThan(2 * MIN_GIVE_UP_MS);
      expect(server.stored).toBe("abcd");
    },
  );

  it("asks the status when the last part's answer could not be read", async () => {
    const { server, progress, upload } = harness({ partBytes: 10 });
    server.faults = [
      () => undefined,
      (request, fake) => {
        fake.answer(request);
        return { status: 201 }; // the body was lost with the connection
      },
    ];
    const file = await chunkedUpload(upload);
    expect(file.id).toBe("up1");
    expect(server.log.at(-1)).toBe("GET /files/uploads/up1");
    expect(progress.at(-1)).toBe(10);
  });

  it("refuses a 429 when starting the upload", async () => {
    const { server, waits, upload } = harness();
    server.faults = [
      () => ({ status: 429, body: { error: "at most 10 unfinished uploads" } }),
    ];
    await expect(chunkedUpload(upload)).rejects.toThrow("at most 10");
    expect(waits).toEqual([]);
  });

  it("starts again when a resume finds the upload gone after a failed ask", async () => {
    const { server, waits, started, upload } = harness({ resumeId: "old" });
    server.faults = [drop];
    const file = await chunkedUpload(upload);
    expect(file.id).toBe("up1");
    expect(server.log.slice(0, 3)).toEqual([
      "GET /files/uploads/old",
      "GET /files/uploads/old",
      "POST /files/uploads",
    ]);
    expect(waits).toEqual([1000]);
    expect(started).toEqual(["up1"]);
  });

  it("asks again while the server is finishing the file", async () => {
    const { server, waits, upload } = harness({ partBytes: 10 });
    server.finishingAsks = 3;
    server.faults = [() => undefined, storeThenDrop];
    const file = await chunkedUpload(upload);
    expect(file.id).toBe("up1");
    // The reconnect's wait, then one short wait per ask.
    expect(waits).toEqual([1000, 1000, 1000, 1000]);
    expect(server.log.filter((line) => line.startsWith("GET"))).toHaveLength(4);
  });

  it("stops asking a server that never finishes", async () => {
    const { server, upload } = harness({ partBytes: 10 });
    server.finishingAsks = 1000;
    server.faults = [() => undefined, storeThenDrop];
    await expect(chunkedUpload(upload)).rejects.toThrow("upload failed");
    expect(server.log.filter((line) => line.startsWith("GET"))).toHaveLength(
      1 + MAX_FINISHING_ASKS,
    );
  });

  it("reads the finished file after a 409 from an upload already whole", async () => {
    const { server, upload } = harness({ partBytes: 10 });
    server.faults = [
      () => undefined,
      (request, fake) => {
        fake.answer(request);
        return { status: 409, body: { error: "finished", received: 10 } };
      },
    ];
    const file = await chunkedUpload(upload);
    expect(file.size).toBe(10);
    expect(server.log.at(-1)).toBe("GET /files/uploads/up1");
  });

  it.each([
    [404, "upload not found"],
    [413, "file must be 100 MB or smaller"],
    [507, "the server's storage is full"],
    [403, "you cannot post here"],
  ])("stops on %i with the server's words", async (status, words) => {
    const { server, waits, upload } = harness();
    server.faults = [
      () => undefined,
      () => undefined,
      () => ({ status, body: { error: words } }),
    ];
    await expect(chunkedUpload(upload)).rejects.toThrow(words);
    expect(waits).toEqual([]);
    expect(server.log).toHaveLength(3);
  });

  it("stops when the server refuses to start the upload", async () => {
    const { server, started, upload } = harness();
    server.faults = [() => ({ status: 507, body: { error: "storage full" } })];
    await expect(chunkedUpload(upload)).rejects.toThrow("storage full");
    expect(started).toEqual([]);
    expect(server.log).toEqual(["POST /files/uploads"]);
  });

  it("does not start a second upload when starting one got no answer", async () => {
    const { server, upload } = harness();
    server.faults = [drop];
    await expect(chunkedUpload(upload)).rejects.toThrow("upload failed");
    expect(server.log).toEqual(["POST /files/uploads"]);
  });

  it("cancels on the server when aborted mid-part", async () => {
    const abort = new AbortController();
    const { server, upload } = harness({ signal: abort.signal });
    server.faults = [
      () => undefined,
      () => undefined,
      () => {
        abort.abort();
        return "drop";
      },
    ];
    await expect(chunkedUpload(upload)).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(server.log).toEqual([
      "POST /files/uploads",
      "PUT /files/uploads/up1?offset=0",
      "PUT /files/uploads/up1?offset=4",
      "DELETE /files/uploads/up1",
    ]);
    expect(server.uploadId).toBeUndefined();
  });

  it("cancels when aborted while waiting to reconnect", async () => {
    const abort = new AbortController();
    const { server, upload } = harness({
      signal: abort.signal,
      sleep: async () => {
        abort.abort();
        throw abort.signal.reason;
      },
    });
    server.faults = [() => undefined, drop];
    await expect(chunkedUpload(upload)).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(server.log.at(-1)).toBe("DELETE /files/uploads/up1");
  });

  it("tries a cancel refused for a part still being written once more", async () => {
    const abort = new AbortController();
    const { server, waits, upload } = harness({ signal: abort.signal });
    const busy: Fault = () => ({ status: 409, body: { error: "writing" } });
    server.faults = [
      () => undefined,
      () => {
        abort.abort();
        return "drop";
      },
      busy,
    ];
    await expect(chunkedUpload(upload)).rejects.toMatchObject({
      name: "AbortError",
    });
    // The cancel is not waited for.
    await vi.waitFor(() => expect(server.uploadId).toBeUndefined());
    expect(server.log.slice(2)).toEqual([
      "DELETE /files/uploads/up1",
      "GET /files/uploads/up1",
      "DELETE /files/uploads/up1",
    ]);
    expect(waits).toEqual([1000]);
  });

  it("leaves alone a cancel refused because the file finished", async () => {
    const abort = new AbortController();
    const { server, waits, upload } = harness({
      signal: abort.signal,
      partBytes: 10,
    });
    server.faults = [
      () => undefined,
      // The last part lands as the item is removed.
      (request, fake) => {
        fake.answer(request);
        abort.abort();
        return "drop";
      },
      () => ({ status: 409, body: { error: "the upload has finished" } }),
    ];
    await expect(chunkedUpload(upload)).rejects.toMatchObject({
      name: "AbortError",
    });
    await vi.waitFor(() =>
      expect(server.log.slice(2)).toEqual([
        "DELETE /files/uploads/up1",
        "GET /files/uploads/up1",
      ]),
    );
    await Promise.resolve();
    expect(server.log).toHaveLength(4);
    expect(waits).toEqual([]);
  });

  it("does not wait for the cancel before it rejects", async () => {
    const abort = new AbortController();
    const { server, upload } = harness({ signal: abort.signal });
    const failing = { ...upload };
    failing.send = async (request) => {
      if (request.method === "DELETE") return new Promise(() => {});
      return server.send(request);
    };
    server.faults = [
      () => undefined,
      () => {
        abort.abort();
        return "drop";
      },
    ];
    await expect(chunkedUpload(failing)).rejects.toMatchObject({
      name: "AbortError",
    });
  });

  it("makes no request when aborted before it starts", async () => {
    const abort = new AbortController();
    abort.abort();
    const { server, upload } = harness({ signal: abort.signal });
    await expect(chunkedUpload(upload)).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(server.log).toEqual([]);
  });

  it("resumes a failed upload from the bytes the server kept", async () => {
    const first = harness();
    first.server.faults = [() => undefined, () => undefined];
    const failing = { ...first.upload };
    failing.send = async (request) => {
      if (request.method === "PUT" && first.server.stored.length > 0) {
        throw new TypeError("Failed to fetch");
      }
      return first.server.send(request);
    };
    await expect(chunkedUpload(failing)).rejects.toThrow("upload failed");
    expect(first.started).toEqual(["up1"]);

    first.server.log = [];
    first.progress.length = 0;
    const file = await chunkedUpload({ ...first.upload, resumeId: "up1" });
    expect(file.id).toBe("up1");
    expect(first.server.log).toEqual([
      "GET /files/uploads/up1",
      "PUT /files/uploads/up1?offset=4",
      "PUT /files/uploads/up1?offset=8",
    ]);
    expect(first.progress).toEqual([4, 8, 10]);
    // The id is unchanged, so it is not announced again.
    expect(first.started).toEqual(["up1"]);
  });

  it("starts again when the upload to resume is gone", async () => {
    const { server, started, upload } = harness({ resumeId: "old" });
    const file = await chunkedUpload(upload);
    expect(file.id).toBe("up1");
    expect(server.log.slice(0, 3)).toEqual([
      "GET /files/uploads/old",
      "POST /files/uploads",
      "PUT /files/uploads/up1?offset=0",
    ]);
    expect(started).toEqual(["up1"]);
  });

  it("resolves at once when the upload to resume had finished", async () => {
    const { server, upload } = harness({ partBytes: 10 });
    await chunkedUpload(upload);
    server.log = [];
    const file = await chunkedUpload({ ...upload, resumeId: "up1" });
    expect(file.id).toBe("up1");
    expect(server.log).toEqual(["GET /files/uploads/up1"]);
  });
});
