import { describe, expect, it } from "vitest";
import {
  handOver,
  handOverFailed,
  type RecorderState,
  type Recording,
  takeFinished,
} from "./recorder";

// A File stands in as an object: nothing here reads it.
const file = { name: "Screen recording.mp4" } as File;
const origin = { channelId: "general" };

const review = (change: Partial<Recording> = {}): Recording => ({
  kind: "screen",
  origin,
  place: { spaceId: "space", label: "#general" },
  state: "review",
  elapsedMs: 151_000,
  limitMs: 300_000,
  levels: [],
  clip: { file, durationMs: 151_000 },
  ...change,
});

const state = (change: Partial<RecorderState> = {}): RecorderState => ({
  recording: review(),
  finished: null,
  error: null,
  ...change,
});

describe("handOver", () => {
  it("offers the reviewed clip and keeps the review holding it", () => {
    const next = handOver(state());
    expect(next.finished).toEqual({
      kind: "screen",
      origin,
      file,
      durationMs: 151_000,
    });
    expect(next.recording?.state).toBe("review");
    expect(next.recording?.clip?.file).toBe(file);
    expect(next.recording?.adding).toBe(true);
  });

  it("clears the reason the last try failed", () => {
    const next = handOver(
      state({ recording: review({ error: "#general could not be opened." }) }),
    );
    expect(next.recording?.error).toBeUndefined();
  });

  it("does nothing twice, or without a clip under review", () => {
    expect(handOver(state({ recording: review({ adding: true }) }))).toEqual(
      {},
    );
    expect(
      handOver(state({ recording: review({ state: "recording" }) })),
    ).toEqual({});
    expect(handOver(state({ recording: review({ clip: undefined }) }))).toEqual(
      {},
    );
    expect(handOver(state({ recording: null }))).toEqual({});
  });
});

describe("takeFinished", () => {
  const offered = () => {
    const before = state();
    return { ...before, ...handOver(before) };
  };

  it("gives the clip to the composer it was made for, ending the review", () => {
    const { clip, next } = takeFinished(offered(), { channelId: "general" });
    expect(clip?.file).toBe(file);
    expect(next).toEqual({ finished: null, recording: null });
  });

  it("gives nothing to any other composer, and the clip waits", () => {
    for (const other of [
      { channelId: "random" },
      { channelId: "general", threadRootId: "root" },
    ]) {
      const { clip, next } = takeFinished(offered(), other);
      expect(clip).toBeNull();
      expect(next).toEqual({});
    }
  });

  it("keeps a thread's clip for that thread", () => {
    const inThread = { channelId: "general", threadRootId: "root" };
    const before = state({ recording: review({ origin: inThread }) });
    const waiting = { ...before, ...handOver(before) };
    expect(takeFinished(waiting, { channelId: "general" }).clip).toBeNull();
    expect(takeFinished(waiting, inThread).clip?.file).toBe(file);
  });

  it("leaves another recording alone when a finished clip is taken", () => {
    // A voice clip that finished as the next recording began.
    const running = review({ kind: "voice", state: "recording" });
    const { clip, next } = takeFinished(
      state({
        recording: running,
        finished: { kind: "voice", origin, file, durationMs: 2000 },
      }),
      origin,
    );
    expect(clip?.kind).toBe("voice");
    expect(next).toEqual({ finished: null });
  });

  it("gives nothing when nothing is finished", () => {
    expect(takeFinished(state(), origin)).toEqual({ clip: null, next: {} });
  });
});

describe("handOverFailed", () => {
  it("takes the offer back and keeps the clip under review, saying why", () => {
    const before = state();
    const waiting = { ...before, ...handOver(before) };
    const next = handOverFailed(waiting, "#general could not be opened.");
    expect(next.finished).toBeNull();
    expect(next.recording?.state).toBe("review");
    expect(next.recording?.clip?.file).toBe(file);
    expect(next.recording?.adding).toBe(false);
    expect(next.recording?.error).toBe("#general could not be opened.");
  });

  it("does nothing once the clip was taken or discarded", () => {
    expect(handOverFailed(state({ recording: null }), "late")).toEqual({});
    expect(handOverFailed(state(), "late")).toEqual({});
  });
});
