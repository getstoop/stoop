import {
  type ClipKindName,
  clipLength,
  clipLimitMs,
  clipName,
  clock,
} from "../core/clips";
import { announce } from "../stores/announcer";
import { pausePlayback } from "../stores/clipPlayback";
import {
  LEVEL_BARS,
  type Recording,
  type RecordingOrigin,
  type RecordingState,
  sameOrigin,
  useRecorderStore,
} from "../stores/recorder";
import { useVoiceStore } from "../stores/voice";
import {
  type CameraRecorder,
  InputError,
  openCameraRecorder,
} from "./cameraRecorder";
import {
  type Recorder,
  startVoiceRecorder,
  TICK_MS,
  voiceFormat,
} from "./recorder";
import { describeMediaError } from "./voice";

// The one recording the app allows at a time: started from a composer,
// ended by its Stop or Discard, by the limit, by a lost device, by
// joining a voice room, or by leaving the conversation. A voice clip
// records from the press and lands in its composer at the stop. A camera
// clip is made in a dialog, which is the recording from open to close:
// the devices open for a look first (preview), then record, then the
// clip is looked at (review) and added to the composer or thrown away.
// The state the UI draws is in stores/recorder.ts; the devices are
// api/recorder.ts and api/cameraRecorder.ts.

// The kinds that can be recorded here.
export type RecordableKind = "voice" | "camera";

// The devices picked while recording, used again next time.
export const CLIP_MIC_STORAGE_KEY = "stoop.clipMic";
export const CLIP_CAMERA_STORAGE_KEY = "stoop.clipCamera";

// The strip's level bars move this often.
const LEVEL_MS = 100;

// The voice recorder while it records.
let active: Recorder | null = null;
// The camera dialog's devices while they are open, and before that the
// way to call off the asking for them.
let camera: CameraRecorder | null = null;
let opening: AbortController | null = null;
// Counts starts and discards, so an answer that comes after its
// recording was thrown away is known to be late.
let session = 0;

function saved(key: string): string | undefined {
  try {
    return localStorage.getItem(key) ?? undefined;
  } catch {
    return undefined;
  }
}

function remember(key: string, deviceId: string) {
  try {
    localStorage.setItem(key, deviceId);
  } catch {
    // Private mode or storage disabled: the pick lasts for this clip.
  }
}

function current(): Recording | null {
  return useRecorderStore.getState().recording;
}

function patch(change: Partial<Recording>) {
  useRecorderStore.setState((state) =>
    state.recording ? { recording: { ...state.recording, ...change } } : {},
  );
}

// One more level on the strip, and the time when it is running.
function patchLevel(level: number, elapsedMs?: number) {
  const recording = current();
  if (!recording) return;
  patch({
    levels: [...recording.levels, level].slice(-LEVEL_BARS),
    ...(elapsedMs === undefined ? {} : { elapsedMs }),
  });
}

// The states with something recorded that closing the tab would lose.
const HOLDS_A_CLIP: readonly RecordingState[] = [
  "recording",
  "stopping",
  "review",
];

function holdsClip(recording: Recording | null): boolean {
  return !!recording && HOLDS_A_CLIP.includes(recording.state);
}

// Closing or reloading the tab would lose the recording: the browser
// asks first.
function warnBeforeLeaving(event: BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue = "";
}

let warning = false;
useRecorderStore.subscribe((state) => {
  const warn = holdsClip(state.recording);
  if (warn === warning) return;
  warning = warn;
  if (warn) window.addEventListener("beforeunload", warnBeforeLeaving);
  else window.removeEventListener("beforeunload", warnBeforeLeaving);
});

// How long a clip made now may run, for this server's cap on one file.
export function recordingLimitMs(
  kind: ClipKindName,
  maxUploadBytes: number,
): number {
  const wav = kind === "voice" && voiceFormat() === "wav";
  return clipLimitMs(kind, maxUploadBytes, wav);
}

// Starts a clip for the composer at origin: asks for the microphone and
// records a voice clip, or opens the camera clip's dialog. Does nothing
// while another recording is running.
export async function startRecording(
  kind: RecordableKind,
  origin: RecordingOrigin,
  maxUploadBytes: number,
) {
  if (current()) return;
  const limitMs = recordingLimitMs(kind, maxUploadBytes);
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
  useRecorderStore.setState({
    recording: {
      kind,
      origin,
      state: "starting",
      elapsedMs: 0,
      limitMs,
      levels: [],
    },
    finished: null,
    error: null,
  });
  if (kind === "voice") await recordVoice(origin, limitMs);
  else await openCamera();
}

async function recordVoice(origin: RecordingOrigin, limitMs: number) {
  const mine = ++session;
  let ticks = 0;
  let recorder: Recorder;
  try {
    recorder = await startVoiceRecorder({
      deviceId: saved(CLIP_MIC_STORAGE_KEY),
      limitMs,
      onTick: ({ elapsedMs, level }) => {
        if (mine !== session || ticks++ % (LEVEL_MS / TICK_MS) !== 0) return;
        patchLevel(level, elapsedMs);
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
  announce(`Recording a voice clip, ${clock(limitMs / 1000)} at most`);
  // Joining a voice room ends the recording and keeps it, as the limit
  // does. Watched from here, off the voice store, so the voice client
  // knows nothing of clips.
  const unwatchCalls = useVoiceStore.subscribe(() => {
    if (inCall()) stopRecording();
  });

  const recorded = await recorder.finished;
  unwatchCalls();
  if (active === recorder) active = null;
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

// Asks for the camera and the microphone for the dialog that is open,
// and follows them until they are let go. With picks, those devices in
// place of the remembered ones.
async function openCamera(
  picks: { cameraId?: string; microphoneId?: string } = {},
) {
  const mine = ++session;
  patch({
    state: "starting",
    elapsedMs: 0,
    levels: [],
    preview: undefined,
    clip: undefined,
    error: undefined,
  });
  let opened: CameraRecorder;
  const asking = new AbortController();
  opening = asking;
  try {
    opened = await openCameraRecorder({
      cameraId: picks.cameraId ?? saved(CLIP_CAMERA_STORAGE_KEY),
      microphoneId: picks.microphoneId ?? saved(CLIP_MIC_STORAGE_KEY),
      signal: asking.signal,
      onTick: ({ level, elapsedMs }) => {
        if (mine === session) patchLevel(level, elapsedMs);
      },
    });
  } catch (err) {
    if (mine !== session) return;
    // The dialog stays, saying why: another device can be picked there.
    patch({
      state: "preview",
      error:
        err instanceof InputError
          ? describeMediaError(err.reason, err.what)
          : err instanceof Error
            ? err.message
            : String(err),
    });
    return;
  }
  // Closed while the browser was asking.
  if (mine !== session) {
    opened.close();
    return;
  }
  // A call was joined while the browser was asking.
  if (inCall()) {
    opened.close();
    useRecorderStore.setState({ recording: null });
    return;
  }
  camera = opened;
  // A pick is remembered only when it is the device that opened, not
  // the default one standing in for it.
  if (picks.cameraId && opened.cameraId() === picks.cameraId) {
    remember(CLIP_CAMERA_STORAGE_KEY, picks.cameraId);
  }
  if (picks.microphoneId && opened.microphoneId() === picks.microphoneId) {
    remember(CLIP_MIC_STORAGE_KEY, picks.microphoneId);
  }
  patch({
    state: "preview",
    preview: opened.preview(),
    cameraId: opened.cameraId(),
    deviceId: opened.microphoneId(),
  });
  // Joining a voice room stops a recording and keeps it; before one has
  // started there is nothing to keep, and the dialog closes.
  const unwatchCalls = useVoiceStore.subscribe(() => {
    if (!inCall()) return;
    if (current()?.state === "preview") discardRecording();
    else stopRecording();
  });

  const recorded = await opened.finished;
  unwatchCalls();
  if (camera === opened) camera = null;
  if (mine !== session) return;
  if (recorded) {
    patch({ state: "review", clip: recorded, preview: undefined });
    announce(`Camera clip recorded, ${clipLength(recorded.durationMs)}`);
    return;
  }
  // Not closed from here, and nothing to keep: a device went before the
  // recording started, or the recorder failed.
  patch({
    state: "preview",
    preview: undefined,
    error:
      current()?.state === "preview"
        ? "The camera or microphone was disconnected."
        : "The recording could not be saved.",
  });
}

// The camera dialog's Start: records from the devices that are open.
export function startCameraRecording() {
  const recording = current();
  if (!camera || recording?.state !== "preview") return;
  try {
    camera.start(recording.limitMs);
  } catch {
    patch({ error: "The recording could not start." });
    return;
  }
  patch({ state: "recording", elapsedMs: 0, error: undefined });
  announce(
    `Recording a camera clip, ${clock(recording.limitMs / 1000)} at most`,
  );
}

// Opens the camera dialog's devices again: after a clip was looked at
// and not wanted (Record again), or when they could not be opened or
// were lost (Try again).
export function reopenCamera() {
  const recording = current();
  if (recording?.kind !== "camera") return;
  const idle = recording.state === "preview" && !camera;
  if (recording.state !== "review" && !idle) return;
  if (inCall()) {
    patch({ error: "Leave the call to record" });
    return;
  }
  if (recording.state === "review") announce("Recording discarded");
  openCamera();
}

// Shows and records another camera or microphone in the camera dialog,
// before it records, and remembers the pick. One that cannot be opened
// leaves the old one in use and remembered, and says why in the dialog.
export async function pickCameraDevice(
  what: "Camera" | "Microphone",
  deviceId: string,
) {
  const recording = current();
  if (recording?.kind !== "camera" || recording.state !== "preview") return;
  const opened = camera;
  // Nothing is open: the pick is another try at opening.
  if (!opened) {
    await openCamera(
      what === "Camera" ? { cameraId: deviceId } : { microphoneId: deviceId },
    );
    return;
  }
  try {
    if (what === "Camera") await opened.switchCamera(deviceId);
    else await opened.switchMicrophone(deviceId);
  } catch (err) {
    if (camera === opened) patch({ error: describeMediaError(err, what) });
    return;
  }
  if (camera !== opened) return;
  // Remembered only when it took: a pick that came too late was dropped.
  const inUse = what === "Camera" ? opened.cameraId() : opened.microphoneId();
  if (inUse === deviceId) {
    remember(
      what === "Camera" ? CLIP_CAMERA_STORAGE_KEY : CLIP_MIC_STORAGE_KEY,
      deviceId,
    );
  }
  patch({
    preview: opened.preview(),
    cameraId: opened.cameraId(),
    deviceId: opened.microphoneId(),
    error: undefined,
  });
}

// Hands the clip under review to the composer it was made for: it lands
// in the store's `finished`, and the dialog closes.
export function addReviewedClip() {
  const recording = current();
  if (recording?.state !== "review" || !recording.clip) return;
  session++;
  useRecorderStore.setState({
    recording: null,
    finished: {
      kind: recording.kind,
      origin: recording.origin,
      ...recording.clip,
    },
  });
  announce(`${clipName(recording.kind)} added to the message`);
}

// Ends the recording and keeps it: a voice clip lands in the store's
// `finished` for its composer, a camera clip goes to review.
export function stopRecording() {
  const running = active ?? camera;
  if (!running || current()?.state !== "recording") return;
  patch({ state: "stopping" });
  running.stop();
}

// In a voice room, or on the way into one.
function inCall(): boolean {
  const voice = useVoiceStore.getState();
  return voice.connection !== null || voice.switching;
}

// Ends the recording, the wait for the devices or the camera dialog, and
// keeps nothing.
export function discardRecording() {
  const recording = current();
  if (!recording) return;
  session++;
  active?.discard();
  // The camera may be open already while the microphone is asked for.
  opening?.abort();
  opening = null;
  camera?.close();
  camera = null;
  useRecorderStore.setState({ recording: null, finished: null });
  // A camera dialog shut before it recorded had nothing to discard.
  if (recording.kind === "voice" || holdsClip(recording)) {
    announce("Recording discarded");
  }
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

// Records a voice clip from another input from now on, without
// stopping, and remembers the pick. One that cannot be opened leaves the
// old one in use and remembered, and says why in the composer. A pick
// made while the recording is being put together comes too late and is
// ignored.
export async function switchRecordingMic(deviceId: string) {
  const recorder = active;
  const recording = current();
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
  remember(CLIP_MIC_STORAGE_KEY, deviceId);
  if (active === recorder) patch({ deviceId: recorder.deviceId() });
}
