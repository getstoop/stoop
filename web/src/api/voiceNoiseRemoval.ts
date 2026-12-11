import type { LocalAudioTrack, Room } from "livekit-client";
import {
  denoiseAvailable,
  loadDenoiseAssets,
  onDenoiseFound,
} from "./denoiseAssets";
import { DENOISE_PROCESSOR } from "./denoiseLoad";
import { type DenoiseProcessor, startDenoise } from "./denoiseProcessor";
import { useNoiseRemovalStore } from "./noiseRemoval";
import {
  type NoiseRemoval,
  outgoingMicCapture,
  reclaimOutgoingMic,
} from "./outgoingMic";

// Applies the "Remove background noise" choice (api/noiseRemoval.ts) to
// the call's microphone: on, the track is reopened without the browser's
// own noise removal and the model is set on it as its processor; off,
// the reverse. The publication stays as it is either way. One run at a
// time, each working from the choice and the track as they stand when it
// starts, so a flip made mid-change is simply the next run.
// docs/architecture/voice.md → Noise removal.

let room: Room | null = null;
let changed = () => {};
// The model on the call's microphone, when it is.
let applied: { track: LocalAudioTrack; processor: DenoiseProcessor } | null =
  null;
// What each track we reopened was last captured with; a track not here
// is as the join made it, "off".
const captured = new WeakMap<LocalAudioTrack, NoiseRemoval>();
let queue: Promise<void> = Promise.resolve();

const store = () => useNoiseRemovalStore.getState();

// Follows a room from its join: the choice is applied to its microphone
// whenever one is published (the join's, or one opened by a later
// unmute). onChanged runs after each change, for whatever reads the
// track that is sent.
export function watchNoiseRemoval(joined: Room, onChanged: () => void) {
  room = joined;
  changed = onChanged;
  // Asked now, so the microphone menu knows by the time it opens.
  void denoiseAvailable();
  joined.on("localTrackPublished", (publication) => {
    if (publication.source === "microphone") syncNoiseRemoval();
  });
  joined.on("disconnected", () => {
    if (room !== joined) return;
    // LiveKit stopped the track, which destroyed its processor.
    room = null;
    applied = null;
    if (store().phase !== "off") store().setPhase("off");
    if (store().capture !== "off") store().setCapture("off");
  });
}

useNoiseRemovalStore.subscribe((state, previous) => {
  if (state.strength !== previous.strength)
    applied?.processor.setStrength(state.strength);
  if (state.enabled !== previous.enabled) syncNoiseRemoval();
});

function syncNoiseRemoval() {
  queue = queue.then(reconcile).catch(() => {});
}

// The files were found by a probe after the one at the call's start got
// no answer: a stored "on" is applied now.
onDenoiseFound(syncNoiseRemoval);

function micTrack(of: Room): LocalAudioTrack | null {
  for (const publication of of.localParticipant.audioTrackPublications.values())
    if (publication.source === "microphone")
      return publication.audioTrack ?? null;
  return null;
}

async function reconcile() {
  const joined = room;
  const track = joined && micTrack(joined);
  if (!joined || !track) return;
  const want = store().enabled && (await denoiseAvailable());
  if (room !== joined || micTrack(joined) !== track) return;
  const on =
    applied?.track === track && track.getProcessor() === applied.processor;
  if (want && !on) await turnOn(joined, track);
  else if (!want) await turnOff(track);
  if (room === joined) changed();
}

// Reopens the microphone with the capture settings for a choice, on the
// device it is on (or the one picked while muted).
async function reopen(track: LocalAudioTrack, capture: NoiseRemoval) {
  if (track.isStopped) throw new Error("the microphone was closed");
  // The menu's level test must not hold the old settings open.
  reclaimOutgoingMic();
  const asked = outgoingMicCapture(capture);
  try {
    // Another capture of this microphone (a clip being recorded, a level
    // test still opening) can make Chromium hand over its processing in
    // place of what was asked. The new track says what it got, so one
    // that got the wrong noise suppression is reopened, once.
    for (let attempt = 0; attempt < 2; attempt++) {
      await track.restartTrack({
        ...asked,
        deviceId: track.constraints.deviceId,
      });
      const got = track.mediaStreamTrack.getSettings().noiseSuppression;
      if (got === undefined || got === asked.noiseSuppression) break;
    }
    captured.set(track, capture);
  } finally {
    // Also after a failure, so the level test opens again; not after the
    // call has ended, which put the store back already.
    if (!track.isStopped) store().setCapture(captured.get(track) ?? "off");
  }
}

async function turnOn(joined: Room, track: LocalAudioTrack) {
  const wanted = () =>
    room === joined && micTrack(joined) === track && store().enabled;
  let processor: DenoiseProcessor | null = null;
  store().setPhase("loading");
  try {
    // Until the model is running the call keeps the browser's own noise
    // removal; only then is the microphone reopened without it.
    const assets = await loadDenoiseAssets(store().setProgress);
    if (wanted())
      processor = await startDenoise(assets, store().strength, () =>
        store().fallBack(),
      );
    if (!processor || !wanted()) {
      await processor?.destroy();
      store().setPhase("off");
      return;
    }
    await reopen(track, "on");
    // The call may have ended while the microphone reopened; a processor
    // set on a stopped track would never be destroyed.
    if (track.isStopped) throw new Error("the microphone was closed");
    // The slider may have moved while the model started.
    processor.setStrength(store().strength);
    await track.setProcessor(processor);
    applied = { track, processor };
    store().setPhase("on");
  } catch {
    // One that got as far as the track is the track's to destroy, when
    // turnOff stops it or LiveKit stops the track.
    if (processor && track.getProcessor() !== processor)
      await processor.destroy();
    // A call that ended under the change is no failure of the model.
    if (room === joined && micTrack(joined) === track && !track.isStopped)
      store().fallBack();
    else store().setPhase("off");
  }
}

// Removes the model, if this track has it, and puts back the browser's
// own noise removal, if this track was reopened without it or a reopen
// for the model failed and left it ended (LiveKit closes the old capture
// before it asks for the new one).
async function turnOff(track: LocalAudioTrack) {
  applied = null;
  try {
    if (track.getProcessor()?.name === DENOISE_PROCESSOR)
      await track.stopProcessor();
  } catch {
    // The reopen below still puts a live track on the sender.
  }
  try {
    const ended = track.mediaStreamTrack.readyState === "ended";
    if (captured.get(track) === "on" || ended) await reopen(track, "off");
  } catch {
    // The microphone would not reopen (unplugged, say); the next change
    // of the switch tries again.
  }
  if (store().phase !== "off") store().setPhase("off");
}
