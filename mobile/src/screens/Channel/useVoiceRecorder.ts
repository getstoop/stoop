import { CLIP_BITS_PER_SECOND } from "@stoop/core/clips";
import {
  type AudioMode,
  type RecordingOptions,
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
} from "expo-audio";
import { useEffect, useRef, useState } from "react";
import { AppState, Platform } from "react-native";
import {
  atLimit,
  fillLevels,
  levelFromDb,
  recentLevels,
  recordedClip,
  SAMPLE_MS,
  voiceLimitMs,
} from "./recording";
import { deleteRecording } from "./recordingFiles";

// A composer's voice recorder (expo-audio): asks for the microphone,
// records AAC in an .m4a in the app's cache, reads the time and the
// level ten times a second for the strip and the clip's bars, and ends
// with a clip to hold or with nothing. It stops itself, keeping the
// clip, at the limit (recording.ts voiceLimitMs), when a call is joined,
// when the app goes to the background and when the system takes the
// microphone (a phone call); leaving the composer discards.
//
// On iOS the audio session is the app's one: it is put in the recording
// category as a recording starts and back in the playback one as it
// ends, so a file played after it comes out of the loudspeaker and
// expo-video's players set their own options from there. A call has the
// session to itself, so it is left alone while one is on. Android has
// no such session and is told nothing.

// The preset's AAC in MPEG-4, in one channel at the bitrate the limit is
// worked out from, with the level read.
const OPTIONS: RecordingOptions = {
  ...RecordingPresets.HIGH_QUALITY,
  numberOfChannels: 1,
  bitRate: CLIP_BITS_PER_SECOND.voice,
  isMeteringEnabled: true,
};

const RECORDING: Partial<AudioMode> = { allowsRecording: true, playsInSilentMode: true, interruptionMode: "doNotMix" };
const PLAYBACK: Partial<AudioMode> = {
  allowsRecording: false,
  playsInSilentMode: true,
  interruptionMode: "mixWithOthers",
};

export type RecorderPhase = "idle" | "starting" | "recording";

// What the strip draws, read as it changes (useSyncExternalStore), so
// the composer is not drawn again ten times a second.
export type Meter = { elapsedMs: number; limitMs: number; levels: number[] };
export type MeterStore = { get: () => Meter; subscribe: (listener: () => void) => () => void };

// How it ended with a clip: Stop, the limit, or the recording taken
// from it (a call, the background, the system).
export type RecorderEnd = "stop" | "limit" | "taken";
// Why it did not start: the microphone refused, a cap too small for any
// clip, or the recorder failing.
export type RecorderProblem = "refused" | "small" | "failed";

export type RecordedClip = ReturnType<typeof recordedClip>;

function createMeter() {
  let value: Meter = { elapsedMs: 0, limitMs: 0, levels: recentLevels([]) };
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next: Meter) {
      value = next;
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export function useVoiceRecorder(options: {
  maxUploadBytes: number;
  // In a call, or on the way into one: it has the microphone.
  inCall: boolean;
  // The microphone is about to open: whatever plays is paused.
  onStart: () => void;
  onClip: (clip: RecordedClip, end: RecorderEnd) => void;
  onProblem: (problem: RecorderProblem) => void;
}) {
  const recorder = useAudioRecorder(OPTIONS);
  const [phase, setPhase] = useState<RecorderPhase>("idle");
  // The phase as last set, for what runs between renders.
  const live = useRef<RecorderPhase>("idle");
  const move = (next: RecorderPhase) => {
    live.current = next;
    setPhase(next);
  };
  const latest = useRef(options);
  latest.current = options;
  const [meter] = useState(createMeter);
  // Counts starts and ends, so a start that finds it moved on gives up.
  const session = useRef(0);
  // A start still on its way, a second one waits out.
  const starting = useRef(false);
  const gone = useRef(false);
  const timer = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  // The recording being made: its file, its levels and its time so far.
  const file = useRef<string | null>(null);
  const levels = useRef<number[]>([]);
  const elapsed = useRef(0);

  const restoreSession = async () => {
    if (Platform.OS !== "ios" || latest.current.inCall) return;
    await setAudioModeAsync(PLAYBACK).catch(() => {});
  };

  // Stops a recorder that may not have started, and drops its file.
  const abandon = async () => {
    try {
      await recorder.stop();
    } catch {
      // not recording
    }
    if (file.current) deleteRecording(file.current);
    file.current = null;
    await restoreSession();
  };

  const end = async (keep: boolean, why: RecorderEnd) => {
    if (live.current === "idle") return;
    const recording = live.current === "recording";
    session.current++;
    clearInterval(timer.current);
    move("idle");
    // Given up while it was starting: the start cleans up after itself.
    if (!recording) return;
    const uri = file.current;
    file.current = null;
    let durationMs = elapsed.current;
    try {
      durationMs = recorder.getStatus().durationMillis || durationMs;
    } catch {
      // The last reading stands.
    }
    try {
      await recorder.stop();
    } catch {
      // The file holds what was written.
    }
    await restoreSession();
    if (!uri) return;
    if (keep && durationMs > 0 && !gone.current) {
      latest.current.onClip(recordedClip(uri, durationMs, levels.current, new Date()), why);
    } else {
      deleteRecording(uri);
    }
  };

  const tick = (limitMs: number) => {
    let status: ReturnType<typeof recorder.getStatus>;
    try {
      status = recorder.getStatus();
    } catch {
      return;
    }
    // Paused by the system (a phone call): kept as far as it got.
    if (!status.isRecording) {
      void end(true, "taken");
      return;
    }
    elapsed.current = status.durationMillis;
    fillLevels(levels.current, levelFromDb(status.metering), elapsed.current);
    meter.set({ elapsedMs: elapsed.current, limitMs, levels: recentLevels(levels.current) });
    if (atLimit(elapsed.current, limitMs)) void end(true, "limit");
  };

  const start = async () => {
    if (live.current !== "idle" || starting.current) return;
    const limitMs = voiceLimitMs(latest.current.maxUploadBytes);
    if (limitMs < 1000) {
      latest.current.onProblem("small");
      return;
    }
    const mine = ++session.current;
    const over = () => mine !== session.current;
    levels.current = [];
    elapsed.current = 0;
    meter.set({ elapsedMs: 0, limitMs, levels: recentLevels([]) });
    starting.current = true;
    move("starting");
    try {
      let granted = false;
      try {
        granted = (await requestRecordingPermissionsAsync()).granted;
      } catch {
        // Read as a refusal.
      }
      if (over()) return;
      if (!granted) {
        move("idle");
        latest.current.onProblem("refused");
        return;
      }
      latest.current.onStart();
      try {
        if (Platform.OS === "ios") await setAudioModeAsync(RECORDING);
        await recorder.prepareToRecordAsync();
        file.current = recorder.uri;
        if (!over()) recorder.record();
      } catch {
        if (!over()) {
          move("idle");
          latest.current.onProblem("failed");
        }
        await abandon();
        return;
      }
      if (over()) {
        await abandon();
        return;
      }
      move("recording");
      timer.current = setInterval(() => tick(limitMs), SAMPLE_MS);
    } finally {
      starting.current = false;
    }
  };

  // A call joined takes the microphone: the clip is kept as far as it got.
  const { inCall } = options;
  useEffect(() => {
    if (inCall) void end(true, "taken");
  }, [inCall]);

  // No recording goes on in the background. Only one that is running is
  // stopped: Android's permission prompt reads as the background too.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "background" && live.current === "recording") void end(true, "taken");
    });
    return () => sub.remove();
  }, []);

  // The composer going discards: the recorder is released with it
  // (useAudioRecorder), which stops it.
  useEffect(
    () => () => {
      gone.current = true;
      session.current++;
      clearInterval(timer.current);
      if (live.current !== "recording") return;
      live.current = "idle";
      const uri = file.current;
      file.current = null;
      if (uri) deleteRecording(uri);
      void restoreSession();
    },
    [],
  );

  return {
    phase,
    meter: meter as MeterStore,
    start,
    // Ends it and keeps the clip.
    stop: () => end(true, "stop"),
    // Ends it, or the wait for the microphone, and keeps nothing.
    discard: () => end(false, "stop"),
  };
}
