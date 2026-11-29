import {
  type ClipKindName,
  clipLength,
  clipLimitMs,
  clock,
} from "../core/clips";
import { announce } from "../stores/announcer";
import { pausePlayback } from "../stores/clipPlayback";
import {
  LEVEL_BARS,
  type Recording,
  type RecordingOrigin,
  sameOrigin,
  useRecorderStore,
} from "../stores/recorder";
import { useVoiceStore } from "../stores/voice";
import {
  type Recorder,
  startVoiceRecorder,
  TICK_MS,
  voiceFormat,
} from "./recorder";
import { describeMediaError } from "./voice";

// The one recording the app allows at a time: started from a composer,
// ended by its Stop or Discard, by the limit, by a lost microphone, by
// joining a voice room, or by leaving the conversation. The state the UI
// draws is in stores/recorder.ts; the microphone is api/recorder.ts.

// The input picked in the recording strip, used again next time.
export const CLIP_MIC_STORAGE_KEY = "stoop.clipMic";

// The strip's level bars move this often.
const LEVEL_MS = 100;

let active: Recorder | null = null;
// Counts starts and discards, so an answer that comes after its
// recording was thrown away is known to be late.
let session = 0;

function savedMic(): string | undefined {
  try {
    return localStorage.getItem(CLIP_MIC_STORAGE_KEY) ?? undefined;
  } catch {
    return undefined;
  }
}

function patch(change: Partial<Recording>) {
  useRecorderStore.setState((state) =>
    state.recording ? { recording: { ...state.recording, ...change } } : {},
  );
}

// Closing or reloading the tab would lose the recording: the browser
// asks first.
function warnBeforeLeaving(event: BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue = "";
}

// How long a clip made now may run, for this server's cap on one file.
export function recordingLimitMs(
  kind: ClipKindName,
  maxUploadBytes: number,
): number {
  return clipLimitMs(kind, maxUploadBytes, voiceFormat() === "wav");
}

// Asks for the microphone and starts a voice clip for the composer at
// origin. Does nothing while another recording is running.
export async function startRecording(
  origin: RecordingOrigin,
  maxUploadBytes: number,
) {
  if (useRecorderStore.getState().recording) return;
  const limitMs = recordingLimitMs("voice", maxUploadBytes);
  if (limitMs < 1000) {
    useRecorderStore.setState({
      error: {
        origin,
        message: "This server's file size limit is too small for a clip.",
      },
    });
    return;
  }
  // A clip playing through the speakers would be recorded.
  pausePlayback();
  const mine = ++session;
  useRecorderStore.setState({
    recording: {
      kind: "voice",
      origin,
      state: "starting",
      elapsedMs: 0,
      limitMs,
      levels: [],
    },
    finished: null,
    error: null,
  });
  let ticks = 0;
  let recorder: Recorder;
  try {
    recorder = await startVoiceRecorder({
      deviceId: savedMic(),
      limitMs,
      onTick: ({ elapsedMs, level }) => {
        if (mine !== session || ticks++ % (LEVEL_MS / TICK_MS) !== 0) return;
        const recording = useRecorderStore.getState().recording;
        if (!recording) return;
        patch({
          elapsedMs,
          levels: [...recording.levels, level].slice(-LEVEL_BARS),
        });
      },
    });
  } catch (err) {
    if (mine !== session) return;
    useRecorderStore.setState({
      recording: null,
      error: { origin, message: describeMediaError(err, "Microphone") },
    });
    return;
  }
  // Discarded while the browser was asking.
  if (mine !== session) {
    recorder.discard();
    return;
  }
  // A call was joined while the browser was asking: it has the
  // microphone now.
  if (inCall()) {
    recorder.discard();
    useRecorderStore.setState({ recording: null });
    return;
  }
  active = recorder;
  patch({ state: "recording", deviceId: recorder.deviceId() });
  window.addEventListener("beforeunload", warnBeforeLeaving);
  announce(`Recording a voice clip, ${clock(limitMs / 1000)} at most`);
  // Joining a voice room ends the recording and keeps it, as the limit
  // does. Watched from here, off the voice store, so the voice client
  // knows nothing of clips.
  const unwatchCalls = useVoiceStore.subscribe(() => {
    if (inCall()) stopRecording();
  });

  const recorded = await recorder.finished;
  unwatchCalls();
  if (active === recorder) {
    active = null;
    window.removeEventListener("beforeunload", warnBeforeLeaving);
  }
  if (mine !== session) return;
  // Not discarded, and nothing to keep: the recorder failed.
  if (!recorded) {
    useRecorderStore.setState({
      recording: null,
      error: { origin, message: "The recording could not be saved." },
    });
    return;
  }
  useRecorderStore.setState({
    recording: null,
    finished: { kind: "voice", origin, ...recorded },
  });
  announce(`Voice clip recorded, ${clipLength(recorded.durationMs)}`);
}

// Ends the recording and keeps it: the clip lands in the store's
// `finished` for its composer.
export function stopRecording() {
  if (!active || useRecorderStore.getState().recording?.state === "stopping")
    return;
  patch({ state: "stopping" });
  active.stop();
}

// In a voice room, or on the way into one.
function inCall(): boolean {
  const voice = useVoiceStore.getState();
  return voice.connection !== null || voice.switching;
}

// Ends the recording, or the wait for the microphone, and keeps nothing.
export function discardRecording() {
  if (!useRecorderStore.getState().recording) return;
  session++;
  active?.discard();
  useRecorderStore.setState({ recording: null, finished: null });
  announce("Recording discarded");
}

// Leaving a conversation discards what was being recorded there, and a
// clip that finished with nobody left to take it.
export function leaveRecording(origin: RecordingOrigin) {
  const { recording, finished, error } = useRecorderStore.getState();
  if (recording && sameOrigin(recording.origin, origin)) discardRecording();
  if (finished && sameOrigin(finished.origin, origin)) {
    useRecorderStore.setState({ finished: null });
  }
  if (error && sameOrigin(error.origin, origin)) {
    useRecorderStore.setState({ error: null });
  }
}

// Records from another input from now on, without stopping, and
// remembers the pick. One that cannot be opened leaves the old one in
// use and remembered, and says why in the composer. A pick made while
// the recording is being put together comes too late and is ignored.
export async function switchRecordingMic(deviceId: string) {
  const recorder = active;
  const recording = useRecorderStore.getState().recording;
  if (!recorder || recording?.state !== "recording") return;
  try {
    await recorder.switchDevice(deviceId);
  } catch (err) {
    if (active === recorder) {
      useRecorderStore.setState({
        error: {
          origin: recording.origin,
          message: describeMediaError(err, "Microphone"),
        },
      });
    }
    return;
  }
  try {
    localStorage.setItem(CLIP_MIC_STORAGE_KEY, deviceId);
  } catch {
    // Private mode or storage disabled: the pick lasts for this clip.
  }
  if (active === recorder) patch({ deviceId: recorder.deviceId() });
}
