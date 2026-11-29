import { CLIP_BITS_PER_SECOND } from "@stoop/core/clips";
import {
  type AudioMode,
  type RecordingOptions,
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
} from "expo-audio";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AppState, Platform } from "react-native";
import {
  atLimit,
  fillLevels,
  keepable,
  levelFromDb,
  recentLevels,
  recordedClip,
  SAMPLE_MS,
  voiceLimitMs,
} from "./recording";
import { deleteRecording, recordingSize } from "./recordingFiles";

// A composer's voice recorder (expo-audio): asks for the microphone,
// records AAC in an .m4a in the app's cache, reads the time and the
// level ten times a second for the strip and the clip's bars, and ends
// with a clip to hold or with nothing. It stops itself, keeping the
// clip, at the limit (recording.ts voiceLimitMs), when a call is joined,
// when its screen is covered or left behind, when the app goes to the
// background, when the system takes the microphone (a phone call) and
// when the recorder says it failed; the composer going discards. What
// ended is held only when it is a clip worth holding (recording.ts
// keepable): otherwise its file is deleted and the composer is told.
//
// The app records one clip at a time: a second composer (a thread over
// its channel) starts nothing while one anywhere is recording or still
// stopping, and says so (`elsewhere`).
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

// Stopping lasts from a recording's end until its clip has reached the
// composer (or been dropped), so nothing is sent without it meanwhile.
export type RecorderPhase = "idle" | "starting" | "recording" | "stopping";

// What the strip draws, read as it changes (useSyncExternalStore), so
// the composer is not drawn again ten times a second.
export type Meter = { elapsedMs: number; limitMs: number; levels: number[] };
export type MeterStore = { get: () => Meter; subscribe: (listener: () => void) => () => void };

// How it ended: Stop, the limit, or the recording taken from it (a
// call, a covered screen, the background, the system, a failure).
export type RecorderEnd = "stop" | "limit" | "taken";
// Why there is no clip: the microphone refused, a cap too small for any
// clip, the recorder not starting, a recording too short to keep, or
// one that left no file to send.
export type RecorderProblem = "refused" | "small" | "failed" | "short" | "unsaved";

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

// The one recording the app allows: whichever recorder holds it, from
// its start until it has stopped and given the audio session back.
let holder: object | null = null;
const watchers = new Set<() => void>();
const setHolder = (next: object | null) => {
  holder = next;
  for (const watcher of watchers) watcher();
};
const watchHolder = (watcher: () => void) => {
  watchers.add(watcher);
  return () => {
    watchers.delete(watcher);
  };
};

export function useVoiceRecorder(options: {
  maxUploadBytes: number;
  // A call has the microphone: in one, on the way in, or still closing.
  inCall: boolean;
  // The composer's screen is the one in front.
  focused: boolean;
  // The microphone is about to open: whatever plays is paused.
  onStart: () => void;
  onClip: (clip: RecordedClip, end: RecorderEnd) => void;
  // No clip; `end` is how the recording ended, for one that had begun.
  onProblem: (problem: RecorderProblem, end?: RecorderEnd) => void;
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
  // This recorder, as the app's one recording knows it.
  const [me] = useState(() => ({}));
  const elsewhere = useSyncExternalStore(watchHolder, () => holder !== null && holder !== me);
  const release = () => {
    if (holder === me) setHolder(null);
  };
  // Counts starts and ends, so a start that finds it moved on gives up.
  const session = useRef(0);
  const gone = useRef(false);
  // The system's permission prompt is up.
  const asking = useRef(false);
  const timer = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  // The recording being made: its file, its levels and its time so far.
  const file = useRef<string | null>(null);
  const levels = useRef<number[]>([]);
  const elapsed = useRef(0);

  const restoreSession = async () => {
    if (Platform.OS !== "ios" || latest.current.inCall) return;
    await setAudioModeAsync(PLAYBACK).catch(() => {});
  };

  // The recorder's file, or nothing when it can't say.
  const recorderUri = () => {
    try {
      return recorder.uri;
    } catch {
      return null;
    }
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

  // `failed`: the recorder gave up, so what can't be kept was not saved
  // rather than too short.
  const end = async (keep: boolean, why: RecorderEnd, failed = false) => {
    if (live.current === "idle" || live.current === "stopping") return;
    const recording = live.current === "recording";
    session.current++;
    clearInterval(timer.current);
    // Given up while it was starting: the start cleans up after itself.
    if (!recording) {
      move("idle");
      return;
    }
    move("stopping");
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
    release();
    if (!gone.current) move("idle");
    if (!uri) return;
    const verdict = keep && !gone.current ? keepable(durationMs, recordingSize(uri)) : "drop";
    if (verdict === "keep") {
      latest.current.onClip(recordedClip(uri, durationMs, levels.current, new Date()), why);
      return;
    }
    deleteRecording(uri);
    if (verdict !== "drop") latest.current.onProblem(failed ? "unsaved" : verdict, why);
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
    if (live.current !== "idle" || holder !== null) return;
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
    setHolder(me);
    move("starting");
    try {
      let granted = false;
      asking.current = true;
      try {
        granted = (await requestRecordingPermissionsAsync()).granted;
      } catch {
        // Read as a refusal.
      } finally {
        asking.current = false;
      }
      if (over()) return;
      if (!granted) {
        move("idle");
        latest.current.onProblem("refused");
        return;
      }
      latest.current.onStart();
      // A recorder that fails as it prepares may have made its file
      // already; one it still names from last time is a clip's.
      const before = recorderUri();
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
        const made = recorderUri();
        if (!file.current && made && made !== before) file.current = made;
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
      // Held on only by a recording that is running.
      if ((live.current as RecorderPhase) !== "recording") release();
    }
  };

  // A call joined takes the microphone, and a screen covered or left
  // behind is not recorded from: the clip is kept as far as it got.
  const { inCall, focused } = options;
  useEffect(() => {
    if (inCall || !focused) void end(true, "taken");
  }, [inCall, focused]);

  // No recording goes on in the background, and none begins there: one
  // running is stopped and one still starting is given up. Not while
  // the permission prompt is up, which on Android reads as the
  // background too.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "background" && !asking.current) void end(true, "taken");
    });
    return () => sub.remove();
  }, []);

  // The recorder saying it failed (Android's media server dying, an
  // encoder error) ends the recording with whatever can be kept.
  useEffect(() => {
    const sub = recorder.addListener("recordingStatusUpdate", (status) => {
      if (status.hasError && live.current === "recording") void end(true, "taken", true);
    });
    return () => sub.remove();
  }, [recorder]);

  // The composer going discards: the recorder is released with it
  // (useAudioRecorder), which stops it.
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      session.current++;
      clearInterval(timer.current);
      if (live.current !== "recording") return;
      live.current = "idle";
      const uri = file.current;
      file.current = null;
      if (uri) deleteRecording(uri);
      void restoreSession().finally(release);
    };
  }, []);

  return {
    phase,
    // Not idle, as of now and not of the last render: a press in the
    // same moment as Start's.
    busy: () => live.current !== "idle",
    // Another composer is recording, or still stopping.
    elsewhere,
    meter: meter as MeterStore,
    start,
    // Ends it and keeps the clip.
    stop: () => end(true, "stop"),
    // Ends it, or the wait for the microphone, and keeps nothing.
    discard: () => end(false, "stop"),
  };
}
