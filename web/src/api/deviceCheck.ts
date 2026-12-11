import {
  type DeviceCheckState,
  NO_TEST,
  useDeviceCheckStore,
} from "../stores/deviceCheck";
import { useVoiceStore } from "../stores/voice";
import {
  CHECK_LIMIT_MS,
  type CheckEvent,
  type CheckStage,
  holdsMute,
  limitReached,
  nextStage,
} from "./deviceCheckRules";
import {
  type MicCheckSource,
  MicOpenError,
  openMicCheckSource,
} from "./micCheckSource";
import { type MicLoopback, openMicLoopback } from "./micLoopback";
import { createMicPlayback, type MicPlayback } from "./micPlayback";
import { type MicTap, openMicTap } from "./micTap";
import { useNoiseRemovalStore } from "./noiseRemoval";
import {
  activeDevice,
  describeMediaError,
  listDevices,
  toggleMute,
  unmute,
} from "./voice";

// The camera and microphone check: a dialog, opened from the device
// menus during a call, whose recorded test plays your microphone back
// as someone in the room would hear it. This runs the test; the dialog
// (components/DeviceCheck) draws stores/deviceCheck.ts.
//
//   microphone (as the call opens it, with the model where the call
//   runs it: micCheckSource.ts) → loopback (micLoopback.ts) → samples
//   kept as received (micTap.ts) → played back (micPlayback.ts)
//
// From the press that starts a test until the test is thrown away or
// the dialog closes, the person is muted to the room, by the call's own
// mute, and afterwards unmuted again if they were before. Everything is
// let go on every way out: the buttons, Escape, the call ending.
// docs/architecture/voice.md → The camera and microphone check.

// What Opus carries, and so what the far end hands over.
const SAMPLE_RATE = 48_000;
const MAX_SAMPLES = (CHECK_LIMIT_MS / 1000) * SAMPLE_RATE;
// How long a stop goes on listening, for what was said just before the
// press and is still on its way through the loopback.
const DRAIN_MS = 150;
// How often the recording's time and the playback's place are redrawn.
const TICK_MS = 100;

// One test's devices and sound, from its start until it is thrown away.
interface Test {
  context?: AudioContext;
  source?: MicCheckSource;
  loopback?: MicLoopback;
  tap?: MicTap;
  playback?: MicPlayback;
  ticker?: ReturnType<typeof setInterval>;
}

let test: Test | null = null;
// Set while the check holds the person muted: whether to unmute after.
let held: { unmuteAfter: boolean } | null = null;
// The call's mute, when the check asked for one, settling.
let muting: Promise<void> = Promise.resolve();

const check = () => useDeviceCheckStore.getState();
const show = useDeviceCheckStore.setState;
const voice = () => useVoiceStore.getState();
const noise = () => useNoiseRemovalStore.getState();

// Mutes the person to the room for as long as the stage says
// (holdsMute), through the call's own mute, so the room and every
// control here show it; then puts them back. Someone who was muted
// already is left alone, and so is someone who unmuted or deafened
// themselves meanwhile: that was their own choice.
function syncMute(stage: CheckStage) {
  if (holdsMute(stage) === (held !== null)) return;
  if (!held) {
    const unmuteAfter = !voice().muted;
    held = { unmuteAfter };
    muting = unmuteAfter ? toggleMute().catch(() => {}) : Promise.resolve();
    return;
  }
  const { unmuteAfter } = held;
  held = null;
  const { connection, muted, deafened } = voice();
  if (unmuteAfter && connection?.status === "connected" && muted && !deafened)
    unmute();
}

function move(event: CheckEvent, more: Partial<DeviceCheckState> = {}) {
  const stage = nextStage(check().stage, event);
  show({ ...more, stage });
  syncMute(stage);
}

function releaseCapture(current: Test) {
  current.tap?.close();
  current.loopback?.close();
  current.source?.stop();
  current.tap = undefined;
  current.loopback = undefined;
  current.source = undefined;
}

// Lets go of the test's devices and drops its recording.
function endTest() {
  const current = test;
  if (!current) return;
  test = null;
  clearInterval(current.ticker);
  current.playback?.close();
  releaseCapture(current);
  current.context?.close().catch(() => {});
}

// A test that came to nothing. Only a microphone that would not open
// has words for it.
function fail(err: unknown) {
  endTest();
  move("failed", {
    ...NO_TEST,
    error:
      err instanceof MicOpenError
        ? describeMediaError(err.cause, "Microphone")
        : null,
  });
}

// The microphone the call uses, as the microphone menu shows it.
async function callMicrophone(): Promise<string | undefined> {
  const devices = (await listDevices("audioinput")).filter(
    (device) => device.deviceId,
  );
  const active = activeDevice("audioinput");
  const current =
    devices.find((device) => device.deviceId === active) ?? devices[0];
  return current?.deviceId;
}

// Opens the check. Only during a call: its devices are the call's.
export function openDeviceCheck() {
  if (voice().connection?.status !== "connected") return;
  show({ open: true, ...NO_TEST });
}

// Closes the check from any stage, dropping what was recorded.
export function closeDeviceCheck() {
  endTest();
  show({ open: false, ...NO_TEST });
  syncMute("ready");
}

// Throws the test away and goes back to the start.
export function discardCheckRecording() {
  if (!check().open) return;
  endTest();
  move("discard", NO_TEST);
}

// Starts a test, dropping any earlier one. Does nothing while noise
// removal is still getting ready: the call is about to reopen the
// microphone for it.
export async function startCheckRecording() {
  const { open, stage } = check();
  if (!open || nextStage(stage, "record") === stage) return;
  if (noise().phase === "loading") return;
  endTest();
  const current: Test = {};
  test = current;
  const live = () => test === current;
  move("record", NO_TEST);
  try {
    current.context = new AudioContext({
      sampleRate: SAMPLE_RATE,
      latencyHint: "interactive",
    });
    // Muted to the room before the microphone is opened for the test.
    await muting;
    const deviceId = await callMicrophone();
    if (!live()) return;
    // What the call's microphone is opened with and whether the model is
    // on it now, which is what the stored choice has come to.
    const { capture, phase, strength } = noise();
    const source = await openMicCheckSource({
      deviceId,
      capture,
      model: phase === "on",
      strength,
      onLost: () => {
        if (live()) fail(null);
      },
      // The same model on the same computer as the call's: what the
      // call would decide, with the same note in the dialog.
      onTrouble: () => noise().fallBack(),
    });
    if (!live()) return source.stop();
    current.source = source;
    const loopback = await openMicLoopback(source.track);
    if (!live()) return loopback.close();
    current.loopback = loopback;
    if (import.meta.env.DEV && loopback.differences.length > 0)
      // A warning, not a log: development only, and only when the
      // loopback sends otherwise than MIC_SEND says.
      console.warn("The microphone check is not sent as the call is:", {
        differences: loopback.differences,
      });
    const tap = await openMicTap(
      current.context,
      loopback.received,
      MAX_SAMPLES,
    );
    if (!live()) return tap.close();
    current.tap = tap;
    await current.context.resume();
    if (!live()) return;
    tap.start();
    const startedAt = performance.now();
    current.ticker = setInterval(() => {
      const elapsedMs = performance.now() - startedAt;
      show({ elapsedMs });
      if (limitReached(elapsedMs)) void stopCheckRecording();
    }, TICK_MS);
    move("started");
  } catch (err) {
    if (live()) fail(err);
  }
}

// Ends the recording, keeps it, and plays it.
export async function stopCheckRecording() {
  const current = test;
  if (!current?.tap || !current.context || check().stage !== "recording")
    return;
  const live = () => test === current;
  clearInterval(current.ticker);
  move("stop");
  await new Promise((resolve) => setTimeout(resolve, DRAIN_MS));
  if (!live() || !current.tap) return;
  const samples = await current.tap.stop();
  if (!live()) return;
  // The test is in memory: the microphone and the loopback can go.
  releaseCapture(current);
  if (samples.length === 0) return fail(null);
  const playback = createMicPlayback(current.context, samples, () =>
    showPlayback(current),
  );
  current.playback = playback;
  move("recorded", { durationMs: playback.durationMs });
  void playback.play(activeDevice("audiooutput"));
}

// Follows the playback as it starts, pauses and ends.
function showPlayback(current: Test) {
  const playback = current.playback;
  if (test !== current || !playback) return;
  clearInterval(current.ticker);
  if (playback.playing())
    current.ticker = setInterval(
      () => show({ positionMs: playback.positionMs() }),
      TICK_MS,
    );
  show({ playing: playback.playing(), positionMs: playback.positionMs() });
}

// Plays the recorded test, through the call's output, or pauses it.
export function toggleCheckPlayback() {
  const playback = test?.playback;
  if (!playback) return;
  if (playback.playing()) playback.pause();
  else void playback.play(activeDevice("audiooutput"));
}

// The check belongs to the call it was opened in.
useVoiceStore.subscribe((state) => {
  if (check().open && state.connection?.status !== "connected")
    closeDeviceCheck();
});

// The slider is heard as it moves, in a test as in the call.
useNoiseRemovalStore.subscribe((state, previous) => {
  if (state.strength !== previous.strength)
    test?.source?.setStrength(state.strength);
});
