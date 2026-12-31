import type { UploadedFile } from "@stoop/core/attachments";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LocalFile, UploadOptions } from "../../api/files";
import type { Picked } from "./pickers";

// The hook over uploads faked in memory, rendered with web's react-dom
// into a stub element as useVoiceRecorder's test is. What is asserted is
// what a file sent in parts leaves on its item as it goes, what a retry
// asks for, and what is stopped and removed from the server when an item
// or the composer goes.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("react-native", () => ({ Keyboard: { dismiss: () => {} } }));
vi.mock("./pickers", () => ({ pickFrom: vi.fn() }));
vi.mock("./recordingFiles", () => ({
  deleteRecording: () => {},
  deleteRecordings: () => {},
  recordingSize: () => 9000,
}));
// react-dom looks for a window as it loads, and for this much of an
// element to render into.
vi.stubGlobal("window", {});
const { useAttachments } = await import("./useAttachments");

const ignore = () => {};
const container = {
  nodeType: 1,
  tagName: "DIV",
  addEventListener: ignore,
  removeEventListener: ignore,
  ownerDocument: {
    addEventListener: ignore,
    removeEventListener: ignore,
    defaultView: { document: {}, HTMLIFrameElement: class {} },
  },
} as unknown as Element;

const MB = 1024 * 1024;
const PART = 16 * MB;

// One upload the hook started, to answer by hand.
type Started = {
  file: LocalFile;
  options: UploadOptions;
  finish: (uploaded: UploadedFile) => void;
  fail: (err: Error) => void;
};

describe("useAttachments, a file as it uploads", () => {
  let root: Root;
  let hook: ReturnType<typeof useAttachments>;
  const started: Started[] = [];
  const cancelled: string[] = [];
  const upload = (file: LocalFile, options: UploadOptions) =>
    new Promise<UploadedFile>((finish, fail) => {
      started.push({ file, options, finish, fail });
    });
  function Harness() {
    hook = useAttachments(
      { upload, cancel: (uploadId) => cancelled.push(uploadId), maxBytes: 500 * MB, partBytes: async () => PART },
      ignore,
    );
    return null;
  }
  const video: Picked = {
    uri: "file:///picker/street-fair.mov",
    name: "street-fair.mov",
    type: "video/quicktime",
    kind: "video",
    size: 40 * MB,
  };
  // The file as a recording hands one over, which is how a test reaches
  // the hook's add without a picker.
  const hold = () => act(async () => hook.addClip(video));
  const item = () => hook.files[0];

  beforeEach(async () => {
    started.length = 0;
    cancelled.length = 0;
    root = createRoot(container);
    await act(() => root.render(createElement(Harness)));
  });
  afterEach(() => act(() => root.unmount()));

  it("hands the upload the file's size and the server's part size", async () => {
    await hold();
    expect(started).toHaveLength(1);
    expect(started[0].file).toMatchObject({ uri: video.uri, name: video.name });
    expect(started[0].options.partBytes).toBe(PART);
    expect(started[0].options.resumeId).toBeUndefined();
  });

  it("writes how far it is, and that it is reconnecting, on the item", async () => {
    await hold();
    const { options } = started[0];
    expect(item().progress).toBeUndefined();
    await act(() => {
      options.onStarted?.("up-1");
      options.onProgress?.(0.42);
    });
    expect(item()).toMatchObject({ uploadId: "up-1", progress: 0.42, reconnecting: false });
    await act(() => options.onReconnecting?.());
    expect(item()).toMatchObject({ progress: 0.42, reconnecting: true });
    // The next count ends it.
    await act(() => options.onProgress?.(0.5));
    expect(item()).toMatchObject({ progress: 0.5, reconnecting: false });
    expect(hook.uploading).toBe(true);
    await act(async () => started[0].finish({ id: "file-9", name: video.name, contentType: video.type, size: 40 * MB }));
    expect(item()).toMatchObject({ fileId: "file-9", reconnecting: false });
    expect(hook.uploading).toBe(false);
  });

  it("tries a failed one again with the upload the server holds", async () => {
    await hold();
    await act(() => {
      started[0].options.onStarted?.("up-1");
      started[0].options.onProgress?.(0.4);
      started[0].options.onReconnecting?.();
    });
    await act(async () => started[0].fail(new Error("Upload failed")));
    expect(item()).toMatchObject({ error: "Upload failed", uploadId: "up-1", reconnecting: false });
    await act(async () => hook.retry(item().key));
    expect(item().error).toBeUndefined();
    expect(started).toHaveLength(2);
    expect(started[1].options.resumeId).toBe("up-1");
    // A second press while it runs starts nothing more.
    await act(() => hook.retry(item().key));
    expect(started).toHaveLength(2);
    // Nothing was removed from the server meanwhile.
    expect(cancelled).toEqual([]);
  });

  it("tries again from nothing when the request that starts the upload was lost", async () => {
    await hold();
    await act(async () => started[0].fail(new Error("Upload failed")));
    expect(item().uploadId).toBeUndefined();
    await act(async () => hook.retry(item().key));
    expect(started).toHaveLength(2);
    expect(started[1].options.resumeId).toBeUndefined();
    expect(item().error).toBeUndefined();
  });

  it("tries a file that went as the single request again, from the same file", async () => {
    await hold();
    await act(async () => started[0].fail(new Error("Upload failed (502)")));
    expect(item().error).toBe("Upload failed (502)");
    // A send meanwhile leaves it in the composer.
    let sent: unknown[] = [];
    await act(() => {
      sent = hook.take();
    });
    expect(sent).toEqual([]);
    await act(async () => hook.retry(item().key));
    expect(started).toHaveLength(2);
    expect(started[1].file).toMatchObject({ uri: video.uri, name: video.name });
    expect(started[1].options.resumeId).toBeUndefined();
    expect(item().error).toBeUndefined();
    await act(async () => started[1].finish({ id: "file-3", name: video.name, contentType: video.type, size: 40 * MB }));
    expect(item()).toMatchObject({ fileId: "file-3" });
  });

  it("stops a retry whose item is removed before it starts, and removes the upload", async () => {
    await hold();
    await act(() => {
      started[0].options.onStarted?.("up-1");
    });
    await act(async () => started[0].fail(new Error("Upload failed")));
    // Removed in the same turn as the retry, before the upload is asked for.
    await act(async () => {
      hook.retry(item().key);
      hook.remove(item().key);
    });
    expect(hook.files).toEqual([]);
    expect(started).toHaveLength(2);
    expect(started[1].options.signal?.aborted).toBe(true);
    expect(cancelled).toContain("up-1");
    // Its ending writes nothing.
    await act(async () => started[1].fail(new Error("stopped")));
    expect(hook.files).toEqual([]);
  });

  it("keeps a failed one through a send, to try again", async () => {
    await hold();
    await act(() => {
      started[0].options.onStarted?.("up-1");
    });
    await act(async () => started[0].fail(new Error("upload failed")));
    let sent: unknown[] = [];
    await act(() => {
      sent = hook.take();
    });
    expect(sent).toEqual([]);
    expect(hook.files).toHaveLength(1);
  });

  it("stops the upload of an item removed mid-way", async () => {
    await hold();
    await act(() => started[0].options.onStarted?.("up-1"));
    const { signal } = started[0].options;
    await act(() => hook.remove(item().key));
    expect(signal?.aborted).toBe(true);
    expect(hook.files).toEqual([]);
    // What it reports after that is dropped.
    await act(() => started[0].options.onProgress?.(0.9));
    expect(hook.files).toEqual([]);
  });

  it("removes a failed upload from the server when its item is removed", async () => {
    await hold();
    await act(() => started[0].options.onStarted?.("up-1"));
    await act(async () => started[0].fail(new Error("upload failed")));
    await act(() => hook.remove(item().key));
    expect(cancelled).toEqual(["up-1"]);
  });

  it("leaves a finished file on the server when its item is removed", async () => {
    await hold();
    await act(() => started[0].options.onStarted?.("up-1"));
    await act(async () => started[0].finish({ id: "file-9", name: video.name, contentType: video.type, size: 40 * MB }));
    await act(() => hook.remove(item().key));
    expect(cancelled).toEqual([]);
  });

  it("stops what is going and removes what failed as the composer goes", async () => {
    await hold();
    await act(async () => hook.addClip({ ...video, uri: "file:///picker/other.mov", name: "other.mov" }));
    await act(() => {
      started[0].options.onStarted?.("up-1");
      started[1].options.onStarted?.("up-2");
    });
    await act(async () => started[0].fail(new Error("upload failed")));
    await act(() => root.unmount());
    expect(started[1].options.signal?.aborted).toBe(true);
    expect(cancelled).toContain("up-1");
    root = createRoot(container);
  });
});
