import { WAVEFORM_BARS } from "@stoop/core/clips";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SAMPLE_MS } from "./recording";
import type { RecordedClip, RecorderEnd, RecorderPhase, RecorderProblem } from "./useVoiceRecorder";

// The hook over a recorder faked in memory, with React Native's AppState
// and the recordings' files faked too; it renders with web's react-dom
// into a stub element, as useSavedDraft's test does. What is asserted is
// what the composer is handed (a clip, a problem, or nothing), which
// recordings are deleted, and what the audio session was told.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { app, mic, files } = vi.hoisted(() => ({
  app: { listeners: new Set<(state: string) => void>() },
  mic: {
    granted: true,
    // Resolves the permission prompt when a test holds it open.
    answer: null as ((granted: boolean) => void) | null,
    held: false,
    prepareFails: false,
    // Fails once its file is made.
    prepareFailsLate: false,
    // Lets the recorder's preparing go on when a test holds it open.
    prepared: null as (() => void) | null,
    prepareHeld: false,
    recording: false,
    durationMillis: 0,
    metering: -160 as number | undefined,
    made: 0,
    stops: 0,
    modes: [] as { allowsRecording?: boolean }[],
    listeners: new Set<(status: { hasError: boolean }) => void>(),
  },
  // What a recording's file holds, in bytes; nothing when it is missing.
  files: { deleted: [] as string[], size: 9000 as number | undefined },
}));
vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  AppState: {
    currentState: "active",
    addEventListener: (_type: string, listener: (state: string) => void) => {
      app.listeners.add(listener);
      return { remove: () => app.listeners.delete(listener) };
    },
  },
}));
vi.mock("expo-audio", () => ({
  RecordingPresets: { HIGH_QUALITY: { extension: ".m4a", sampleRate: 44100, numberOfChannels: 2, bitRate: 128000 } },
  requestRecordingPermissionsAsync: () =>
    mic.held
      ? new Promise((resolve) => {
          mic.answer = (granted) => resolve({ granted });
        })
      : Promise.resolve({ granted: mic.granted }),
  setAudioModeAsync: async (mode: { allowsRecording?: boolean }) => {
    mic.modes.push(mode);
  },
  useAudioRecorder: () => recorder,
}));
vi.mock("./recordingFiles", () => ({
  deleteRecording: (uri: string) => files.deleted.push(uri),
  recordingSize: () => files.size,
}));
const recorder = {
  uri: null as string | null,
  addListener: (_name: string, listener: (status: { hasError: boolean }) => void) => {
    mic.listeners.add(listener);
    return { remove: () => mic.listeners.delete(listener) };
  },
  prepareToRecordAsync: async () => {
    if (mic.prepareFails) throw new Error("no recorder");
    if (mic.prepareHeld) await new Promise<void>((resolve) => (mic.prepared = resolve));
    recorder.uri = `file:///cache/recording-${++mic.made}.m4a`;
    if (mic.prepareFailsLate) throw new Error("no encoder");
  },
  record: () => {
    mic.recording = true;
  },
  stop: async () => {
    mic.stops++;
    mic.recording = false;
  },
  getStatus: () => ({ isRecording: mic.recording, durationMillis: mic.durationMillis, metering: mic.metering }),
};
// react-dom looks for a window as it loads, and for this much of an
// element to render into.
vi.stubGlobal("window", {});
const { useVoiceRecorder } = await import("./useVoiceRecorder");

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

describe("useVoiceRecorder", () => {
  let root: Root;
  let hook: ReturnType<typeof useVoiceRecorder>;
  // A second composer's recorder (a thread over the channel).
  let other: ReturnType<typeof useVoiceRecorder>;
  const clips: { clip: RecordedClip; end: RecorderEnd }[] = [];
  const problems: RecorderProblem[] = [];
  const problemEnds: (RecorderEnd | undefined)[] = [];
  let paused = 0;
  function Other() {
    other = useVoiceRecorder({
      maxUploadBytes: 100 * MB,
      inCall: false,
      focused: true,
      onStart: ignore,
      onClip: ignore,
      onProblem: ignore,
    });
    return null;
  }
  function Harness({
    inCall,
    maxUploadBytes,
    focused,
    second,
  }: {
    inCall: boolean;
    maxUploadBytes: number;
    focused: boolean;
    second: boolean;
  }) {
    hook = useVoiceRecorder({
      maxUploadBytes,
      inCall,
      focused,
      onStart: () => paused++,
      onClip: (clip, end) => clips.push({ clip, end }),
      onProblem: (problem, end) => {
        problems.push(problem);
        problemEnds.push(end);
      },
    });
    return second ? createElement(Other) : null;
  }
  const show = (inCall = false, maxUploadBytes = 100 * MB, focused = true, second = false) =>
    act(() => root.render(createElement(Harness, { inCall, maxUploadBytes, focused, second })));
  const recorderFails = () =>
    act(async () => {
      for (const listener of mic.listeners) listener({ hasError: true });
    });
  const phase = (): RecorderPhase => hook.phase;
  const start = () => act(() => hook.start());
  // A start left waiting at the permission prompt (mic.held).
  const startAsking = () =>
    act(async () => {
      void hook.start();
    });
  // The recorder running for this long at this level, read as it goes.
  const records = (ms: number, db = -20) =>
    act(async () => {
      mic.metering = db;
      for (let passed = 0; passed < ms; passed += SAMPLE_MS) {
        mic.durationMillis += SAMPLE_MS;
        await vi.advanceTimersByTimeAsync(SAMPLE_MS);
      }
    });
  const appGoes = (state: string) =>
    act(async () => {
      for (const listener of app.listeners) listener(state);
    });

  beforeEach(async () => {
    vi.useFakeTimers();
    Object.assign(mic, {
      granted: true,
      answer: null,
      held: false,
      prepareFails: false,
      prepareFailsLate: false,
      prepared: null,
      prepareHeld: false,
      recording: false,
      durationMillis: 0,
      metering: -160,
      made: 0,
      stops: 0,
      modes: [],
    });
    recorder.uri = null;
    files.deleted = [];
    files.size = 9000;
    clips.length = 0;
    problems.length = 0;
    problemEnds.length = 0;
    paused = 0;
    root = createRoot(container);
    await show();
  });
  afterEach(async () => {
    await act(() => root.unmount());
    vi.useRealTimers();
  });

  it("records once the microphone is allowed, pausing what plays and taking the session", async () => {
    await start();
    expect(phase()).toBe("recording");
    expect(paused).toBe(1);
    expect(mic.recording).toBe(true);
    expect(mic.modes).toEqual([expect.objectContaining({ allowsRecording: true })]);
  });

  it("reads the time and the level for the strip", async () => {
    await start();
    await records(1000, -10);
    const meter = hook.meter.get();
    expect(meter.elapsedMs).toBe(1000);
    expect(meter.limitMs).toBe(600_000);
    expect(meter.levels.at(-1)).toBe(1);
  });

  it("keeps the clip on Stop, with its length and bars, and gives the session back", async () => {
    await start();
    await records(2000);
    await act(() => hook.stop());
    expect(phase()).toBe("idle");
    expect(clips).toHaveLength(1);
    expect(clips[0].end).toBe("stop");
    expect(clips[0].clip.uri).toBe("file:///cache/recording-1.m4a");
    expect(clips[0].clip.clip.durationMs).toBe(2000);
    expect(clips[0].clip.clip.waveform).toHaveLength(WAVEFORM_BARS);
    expect(clips[0].clip.clip.waveform?.[0]).toBeGreaterThan(0);
    expect(mic.modes.at(-1)).toEqual(expect.objectContaining({ allowsRecording: false }));
    expect(files.deleted).toEqual([]);
  });

  it("keeps nothing on Discard, and deletes the recording", async () => {
    await start();
    await records(2000);
    await act(() => hook.discard());
    expect(phase()).toBe("idle");
    expect(clips).toEqual([]);
    expect(mic.recording).toBe(false);
    expect(files.deleted).toEqual(["file:///cache/recording-1.m4a"]);
    expect(mic.modes.at(-1)).toEqual(expect.objectContaining({ allowsRecording: false }));
  });

  it("stops itself at the limit and keeps the clip", async () => {
    // A cap that fits ten seconds at the clip's bitrate.
    const cap = Math.ceil((10 * 48_000) / 8 / 0.9);
    await show(false, cap);
    await start();
    expect(hook.meter.get().limitMs).toBe(10_000);
    await records(9_900);
    expect(phase()).toBe("recording");
    await records(100);
    expect(phase()).toBe("idle");
    expect(clips.map((kept) => kept.end)).toEqual(["limit"]);
    expect(clips[0].clip.clip.durationMs).toBe(10_000);
  });

  it("says a refused microphone is, and records nothing", async () => {
    mic.granted = false;
    await start();
    expect(phase()).toBe("idle");
    expect(problems).toEqual(["refused"]);
    expect(paused).toBe(0);
    expect(mic.made).toBe(0);
    expect(mic.modes).toEqual([]);
  });

  it("says a cap too small for any clip is, without asking for the microphone", async () => {
    await show(false, 1000);
    mic.held = true;
    await start();
    expect(problems).toEqual(["small"]);
    expect(mic.answer).toBeNull();
    expect(phase()).toBe("idle");
  });

  it("says a recorder that will not start did not, and gives the session back", async () => {
    mic.prepareFails = true;
    await start();
    expect(phase()).toBe("idle");
    expect(problems).toEqual(["failed"]);
    expect(clips).toEqual([]);
    expect(mic.modes.at(-1)).toEqual(expect.objectContaining({ allowsRecording: false }));
  });

  it("stops and keeps the clip when a call is joined, leaving the session to the call", async () => {
    await start();
    await records(1500);
    await show(true);
    expect(phase()).toBe("idle");
    expect(clips.map((kept) => kept.end)).toEqual(["taken"]);
    expect(clips[0].clip.clip.durationMs).toBe(1500);
    expect(mic.modes).toEqual([expect.objectContaining({ allowsRecording: true })]);
  });

  it("starts nothing when a call is joined while the microphone is asked for", async () => {
    mic.held = true;
    await startAsking();
    expect(phase()).toBe("starting");
    await show(true);
    expect(phase()).toBe("idle");
    await act(async () => mic.answer?.(true));
    expect(phase()).toBe("idle");
    expect(mic.recording).toBe(false);
    expect(mic.made).toBe(0);
    expect(clips).toEqual([]);
  });

  it("stops and keeps the clip when the app goes to the background", async () => {
    await start();
    await records(1200);
    await appGoes("inactive");
    expect(phase()).toBe("recording");
    await appGoes("background");
    expect(phase()).toBe("idle");
    expect(clips.map((kept) => kept.end)).toEqual(["taken"]);
  });

  it("goes on to record after a permission prompt that read as the background", async () => {
    mic.held = true;
    await startAsking();
    await appGoes("background");
    await appGoes("active");
    expect(phase()).toBe("starting");
    await act(async () => mic.answer?.(true));
    expect(phase()).toBe("recording");
  });

  it("starts nothing when the app goes to the background while the recorder prepares", async () => {
    mic.prepareHeld = true;
    await startAsking();
    expect(phase()).toBe("starting");
    await appGoes("background");
    expect(phase()).toBe("idle");
    await act(async () => mic.prepared?.());
    expect(mic.recording).toBe(false);
    expect(clips).toEqual([]);
    expect(files.deleted).toEqual(["file:///cache/recording-1.m4a"]);
  });

  it("is stopping, and so holds Send, from Stop until the clip is handed over", async () => {
    await start();
    await records(1000);
    let stopped = () => {};
    const stop = recorder.stop;
    recorder.stop = () => new Promise<void>((resolve) => (stopped = resolve)).then(stop);
    await act(async () => {
      void hook.stop();
    });
    expect(phase()).toBe("stopping");
    expect(clips).toEqual([]);
    // A second Stop, or anything else that ends it, does nothing more.
    await appGoes("background");
    await act(async () => stopped());
    recorder.stop = stop;
    expect(phase()).toBe("idle");
    expect(clips).toHaveLength(1);
    expect(mic.stops).toBe(1);
  });

  it("keeps what it has when the system pauses the recorder", async () => {
    await start();
    await records(800);
    mic.recording = false;
    await act(() => vi.advanceTimersByTimeAsync(SAMPLE_MS));
    expect(phase()).toBe("idle");
    expect(clips.map((kept) => kept.end)).toEqual(["taken"]);
    expect(clips[0].clip.clip.durationMs).toBe(800);
  });

  it("discards when the composer goes while recording", async () => {
    await start();
    await records(1000);
    await act(() => root.unmount());
    expect(clips).toEqual([]);
    expect(files.deleted).toEqual(["file:///cache/recording-1.m4a"]);
    root = createRoot(container);
    await show();
  });

  it("stops and keeps the clip when its screen is covered, saying nothing that would open the card", async () => {
    await start();
    await records(1500);
    await show(false, 100 * MB, false);
    expect(phase()).toBe("idle");
    expect(clips.map((kept) => kept.end)).toEqual(["taken"]);
    expect(mic.recording).toBe(false);
    expect(problems).toEqual([]);
  });

  it("starts nothing on a screen that is covered while the microphone is asked for", async () => {
    mic.held = true;
    await startAsking();
    await show(false, 100 * MB, false);
    expect(phase()).toBe("idle");
    await act(async () => mic.answer?.(true));
    expect(mic.recording).toBe(false);
    expect(clips).toEqual([]);
  });

  it("lets one composer record at a time, the other saying so until the first has stopped", async () => {
    await show(false, 100 * MB, true, true);
    expect(other.elsewhere).toBe(false);
    await start();
    expect(hook.elsewhere).toBe(false);
    expect(other.elsewhere).toBe(true);
    await act(() => other.start());
    expect(other.phase).toBe("idle");
    expect(mic.made).toBe(1);
    await records(1000);
    await act(() => hook.stop());
    expect(other.elsewhere).toBe(false);
    expect(clips).toHaveLength(1);
    // And the other way round.
    mic.durationMillis = 0;
    await act(() => other.start());
    expect(other.phase).toBe("recording");
    expect(hook.elsewhere).toBe(true);
    await start();
    expect(phase()).toBe("idle");
    await act(() => other.stop());
    expect(hook.elsewhere).toBe(false);
  });

  it("frees the one recording when the microphone is refused, the recorder fails or the composer goes", async () => {
    await show(false, 100 * MB, true, true);
    mic.granted = false;
    await start();
    expect(other.elsewhere).toBe(false);
    mic.granted = true;
    mic.prepareFails = true;
    await start();
    expect(other.elsewhere).toBe(false);
    mic.prepareFails = false;
    await act(() => other.start());
    expect(hook.elsewhere).toBe(true);
    // The thread is left while it records.
    await show(false, 100 * MB, true, false);
    expect(hook.elsewhere).toBe(false);
  });

  it("drops a recording under half a second, and says it was too short", async () => {
    await start();
    await records(400);
    await act(() => hook.stop());
    expect(clips).toEqual([]);
    expect(files.deleted).toEqual(["file:///cache/recording-1.m4a"]);
    expect(problems).toEqual(["short"]);
    expect(problemEnds).toEqual(["stop"]);
  });

  it("says nothing of a short recording that was discarded", async () => {
    await start();
    await records(200);
    await act(() => hook.discard());
    expect(problems).toEqual([]);
    expect(files.deleted).toEqual(["file:///cache/recording-1.m4a"]);
  });

  it("drops a recording whose file is empty or missing, and says it was not saved", async () => {
    await start();
    await records(2000);
    files.size = 0;
    await act(() => hook.stop());
    mic.durationMillis = 0;
    await start();
    await records(2000);
    files.size = undefined;
    await act(() => hook.stop());
    expect(clips).toEqual([]);
    expect(problems).toEqual(["unsaved", "unsaved"]);
    expect(files.deleted).toEqual(["file:///cache/recording-1.m4a", "file:///cache/recording-2.m4a"]);
  });

  it("ends when the recorder says it failed, keeping a clip that can be kept", async () => {
    await start();
    await records(3000);
    await recorderFails();
    expect(phase()).toBe("idle");
    expect(clips.map((kept) => kept.end)).toEqual(["taken"]);
    expect(problems).toEqual([]);
  });

  it("says a failed recording with nothing to keep was not saved", async () => {
    await start();
    await records(300);
    await recorderFails();
    expect(phase()).toBe("idle");
    expect(clips).toEqual([]);
    expect(problems).toEqual(["unsaved"]);
    expect(problemEnds).toEqual(["taken"]);
    expect(files.deleted).toEqual(["file:///cache/recording-1.m4a"]);
  });

  it("ignores what the recorder says while nothing is recorded", async () => {
    await recorderFails();
    expect(problems).toEqual([]);
    expect(phase()).toBe("idle");
  });

  it("deletes the file a recorder made before it failed to start, and no clip's", async () => {
    await start();
    await records(1000);
    await act(() => hook.stop());
    // The recorder still names the clip's file: a failure before a new
    // one is made deletes nothing.
    mic.prepareFails = true;
    await start();
    expect(files.deleted).toEqual([]);
    mic.prepareFails = false;
    mic.prepareFailsLate = true;
    await start();
    expect(problems).toEqual(["failed", "failed"]);
    expect(files.deleted).toEqual(["file:///cache/recording-2.m4a"]);
  });

  it("makes a new recording each time", async () => {
    await start();
    await records(500);
    await act(() => hook.stop());
    mic.durationMillis = 0;
    await start();
    await records(700);
    await act(() => hook.stop());
    expect(clips.map((kept) => kept.clip.uri)).toEqual([
      "file:///cache/recording-1.m4a",
      "file:///cache/recording-2.m4a",
    ]);
    expect(clips[1].clip.clip.durationMs).toBe(700);
  });
});
