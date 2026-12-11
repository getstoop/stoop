import {
  type DeviceCheckState,
  NO_TEST,
  useDeviceCheckStore,
} from "../stores/deviceCheck";
import { useVoiceStore } from "../stores/voice";
import {
  CHECK_LIMIT_MS,
  type CheckEvent,
  endsTest,
  holdForTest,
  holdsMute,
  limitReached,
  type MuteHold,
  nextStage,
  noiseSettling,
  restoresMic,
  takenOver,
} from "./deviceCheckRules";
import {
  type MicCheckSource,
  MicOpenError,
  openMicCheckSource,
} from "./micCheckSource";
import { IDLE_MIC_LEVEL, rmsOf, stepMicLevel } from "./micLevel";
import { type MicLoopback, openMicLoopback } from "./micLoopback";
import { createMicPlayback, type MicPlayback } from "./micPlayback";
import { type MicTap, openMicTap } from "./micTap";
import { useNoiseRemovalStore } from "./noiseRemoval";
import { isDesktop } from "./platform";
import { usePushToTalkStore } from "./pushToTalk";
import {
  activeDevice,
  describeMediaError,
  listDevices,
  micSettled,
  toggleMute,
  unmute,
} from "./voice";
import { SAMPLE_MS } from "./voiceLevel";

// The camera and microphone check: a dialog, opened from the device
// menus during a call, whose recorded test plays your microphone back
// as someone in the room would hear it. This runs the test; the dialog
// (components/DeviceCheck) draws stores/deviceCheck.ts.
//
//   microphone (as the call opens it, with the model where the call
//   runs it: micCheckSource.ts) → loopback (micLoopback.ts) → samples
//   kept as received (micTap.ts) → played back (micPlayback.ts)
//
// A test only ever runs while the person is muted to the room, by the
// call's own mute: every press that starts one mutes them if they are
// not, and unmuting by any route ends the test. Afterwards they are
// unmuted again only if the check muted them and they have not touched
// their mute since (deviceCheckRules.ts → the mute hold). Everything is
// let go on every way out: the buttons, Escape, the call ending.
// docs/architecture/voice.md → The camera and microphone check.

// What Opus carries, and so what the far end hands over.
const SAMPLE_RATE = 48_000;
const MAX_SAMPLES = (CHECK_LIMIT_MS / 1000) * SAMPLE_RATE;
// How long a stop goes on listening, for what was said just before the
// press and is still on its way through the loopback.
const DRAIN_MS = 150;
// How often the playback's place is redrawn.
const TICK_MS = 100;

// One test's devices and sound, from its start until it is thrown away.
interface Test {
  // Aborted as the test ends, for whatever is still opening.
  ending: AbortController;
  context?: AudioContext;
  source?: MicCheckSource;
  // Reads the level of what the test is sending.
  meter?: MediaStreamAudioSourceNode;
  loopback?: MicLoopback;
  tap?: MicTap;
  playback?: MicPlayback;
  ticker?: ReturnType<typeof setInterval>;
}

let test: Test | null = null;
// Set while the check holds the person muted.
let held: MuteHold | null = null;
// The call's mute, when the check asked for one, settling.
let muting: Promise<void> = Promise.resolve();
// The check itself is changing the mute, not the person.
let own = false;

const check = () => useDeviceCheckStore.getState();
const show = useDeviceCheckStore.setState;
const voice = () => useVoiceStore.getState();
const noise = () => useNoiseRemovalStore.getState();

// Whether this page listens for the push to talk key. Inside the desktop
// app the shell holds the key and the page cannot tell whether it is on.
const pushToTalk = () => usePushToTalkStore.getState().enabled && !isDesktop();

const micNow = () => ({ muted: voice().muted, pushToTalk: pushToTalk() });

// A press that starts a test: takes the hold if there is none, and
// mutes the call if it is not muted, through the call's own mute, so the
// room and every control here show it.
function muteForTest() {
  const taken = holdForTest(held, micNow());
  held = taken.hold;
  if (!taken.mute) {
    // Muted already, as far as the store knows: a mute made a moment
    // ago may still be on its way to the room.
    muting = micSettled();
    return;
  }
  own = true;
  try {
    muting = toggleMute().catch(() => {});
  } finally {
    own = false;
  }
}

// Lets go of the hold, unmuting whoever the rules say to.
function releaseMute() {
  const hold = held;
  if (!hold) return;
  held = null;
  const { connection, deafened } = voice();
  const connected = connection?.status === "connected";
  if (restoresMic(hold, { ...micNow(), connected, deafened })) unmute();
}

function move(event: CheckEvent, more: Partial<DeviceCheckState> = {}) {
  const stage = nextStage(check().stage, event);
  show({ ...more, stage });
  if (!holdsMute(stage)) releaseMute();
}

function releaseCapture(current: Test) {
  current.tap?.close();
  current.loopback?.close();
  current.meter?.disconnect();
  current.source?.stop();
  current.tap = undefined;
  current.loopback = undefined;
  current.meter = undefined;
  current.source = undefined;
}

// Lets go of the test's devices and drops its recording.
function endTest() {
  const current = test;
  if (!current) return;
  test = null;
  current.ending.abort();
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

// The microphone the call uses, as the microphone menu shows it. Listed
// without asking for permission: where it was refused the list is empty,
// the default microphone is asked for, and opening it is what fails,
// with words.
async function callMicrophone(): Promise<string | undefined> {
  const listed = await listDevices("audioinput", false).catch(() => []);
  const devices = listed.filter((device) => device.deviceId);
  const active = activeDevice("audioinput");
  const current =
    devices.find((device) => device.deviceId === active) ?? devices[0];
  return current?.deviceId;
}

// Opens the check. Only during a call: its devices are the call's. One
// that is open already is left as it is.
export function openDeviceCheck() {
  if (check().open || voice().connection?.status !== "connected") return;
  show({ open: true, ...NO_TEST });
}

// Closes the check from any stage, dropping what was recorded.
export function closeDeviceCheck() {
  endTest();
  show({ open: false, ...NO_TEST });
  releaseMute();
}

// Throws the test away and goes back to the start.
export function discardCheckRecording() {
  if (!check().open) return;
  endTest();
  move("discard", NO_TEST);
}

// Starts a test, dropping any earlier one. Does nothing while noise
// removal is between on and off: the call is about to reopen the
// microphone.
export async function startCheckRecording() {
  const { open, stage } = check();
  if (!open || nextStage(stage, "record") === stage) return;
  if (noiseSettling(noise())) return;
  endTest();
  const current: Test = { ending: new AbortController() };
  test = current;
  const live = () => test === current;
  move("record", NO_TEST);
  muteForTest();
  try {
    const context = new AudioContext({
      sampleRate: SAMPLE_RATE,
      latencyHint: "interactive",
    });
    current.context = context;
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
      signal: current.ending.signal,
    });
    if (!live()) return source.stop();
    current.source = source;
    const loopback = await openMicLoopback(source.track, current.ending.signal);
    if (!live()) return loopback.close();
    current.loopback = loopback;
    if (import.meta.env.DEV && loopback.differences.length > 0)
      // A warning, not a log: development only, and only when the
      // loopback sends otherwise than MIC_SEND says.
      console.warn("The microphone check is not sent as the call is:", {
        differences: loopback.differences,
      });
    const tap = await openMicTap(context, loopback.received, MAX_SAMPLES);
    if (!live()) return tap.close();
    current.tap = tap;
    await context.resume();
    if (!live()) return;
    // The dialog's meter shows what the test is sending, the model's
    // output where it runs, measured as the call's meter measures.
    const analyser = context.createAnalyser();
    analyser.fftSize = 512;
    current.meter = context.createMediaStreamSource(
      new MediaStream([source.track]),
    );
    current.meter.connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    let level = IDLE_MIC_LEVEL;
    tap.start();
    const startedAt = performance.now();
    current.ticker = setInterval(() => {
      const now = performance.now();
      analyser.getFloatTimeDomainData(samples);
      level = stepMicLevel(level, rmsOf(samples), false, now);
      show({ elapsedMs: now - startedAt, level: level.level });
      if (limitReached(now - startedAt)) void stopCheckRecording();
    }, SAMPLE_MS);
    move("started", { level: 0 });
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
  move("recorded", { durationMs: playback.durationMs, level: null });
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

useVoiceStore.subscribe((state, previous) => {
  // The check belongs to the call it was opened in.
  if (check().open && state.connection?.status !== "connected") {
    closeDeviceCheck();
    return;
  }
  // The person changed their own mute under the hold: it is theirs now,
  // and an open microphone ends the test, as Discard does.
  if (state.muted === previous.muted || own || !held) return;
  held = takenOver();
  if (endsTest(state.muted)) discardCheckRecording();
});
