import type {
  AudioProcessorOptions,
  Track,
  TrackProcessor,
} from "livekit-client";
import type { DenoiseAssets } from "./denoiseAssets";
import {
  DENOISE_PROCESSOR,
  DENOISE_SAMPLE_RATE,
  type DenoiseOptions,
  isOverrun,
  STALL_CHECK_MS,
  STALL_LIMIT_MS,
  type StrengthMessage,
  type WorkletMessage,
} from "./denoiseLoad";
import workletUrl from "./denoiseWorklet.ts?worker&url";
import scopeUrl from "./denoiseWorkletScope.ts?worker&url";
import { serverUrl } from "./origin";

// The noise-removal model as a LiveKit track processor: the microphone
// goes in, the cleaned voice comes out as the track that is sent
// (docs/architecture/voice.md → Noise removal).
//
//   microphone → source → the model's worklet → destination → sender
//
// It runs in an AudioContext of its own, because the model works only at
// 48 kHz and the call's playback context runs at the output device's
// rate. The worklet node and the destination are both one channel: a
// destination is two unless told otherwise, and a track that reports two
// is sent in stereo (api/voiceSend.ts).

// public/denoise-glue.js, which imports the model's glue for the worklet.
const GLUE_PATH = "/denoise-glue.js";

// How long the model may take to start before that counts as failing.
const START_TIMEOUT_MS = 15_000;

export interface DenoiseProcessor
  extends TrackProcessor<Track.Kind.Audio, AudioProcessorOptions> {
  // How much noise to remove from now on, in dB.
  setStrength: (strength: number) => void;
}

// Resolves once the worklet says the model is running.
function modelReady(node: AudioWorkletNode): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("the noise-removal model did not start")),
      START_TIMEOUT_MS,
    );
    const settle = (err?: Error) => {
      clearTimeout(timer);
      if (err) reject(err);
      else resolve();
    };
    node.port.onmessage = (event: MessageEvent<WorkletMessage>) => {
      if (event.data.type === "ready") settle();
      else if (event.data.type === "failed")
        settle(new Error(event.data.reason));
    };
    node.onprocessorerror = () =>
      settle(new Error("the noise-removal worklet stopped"));
  });
}

// Starts the model and resolves with a processor ready to be set on the
// microphone's track, so that setting it only has to connect the track.
// Rejects when the model cannot start here. onTrouble is called, at most
// once, if it later stops or cannot keep up (api/denoiseLoad.ts).
export async function startDenoise(
  assets: DenoiseAssets,
  strength: number,
  onTrouble: () => void,
): Promise<DenoiseProcessor> {
  const context = new AudioContext({
    sampleRate: DENOISE_SAMPLE_RATE,
    latencyHint: "interactive",
  });
  let source: MediaStreamAudioSourceNode | null = null;
  let node: AudioWorkletNode | null = null;
  let closed = false;
  let watch: number | undefined;
  const close = async () => {
    if (closed) return;
    closed = true;
    clearInterval(watch);
    source?.disconnect();
    node?.disconnect();
    // Not waited for: a context that has stopped rendering may never
    // finish closing, and what follows is putting the microphone back.
    void context.close().catch(() => {});
  };

  try {
    // In order: the scope's stand-ins, which the glue reads as it loads;
    // the glue; the worklet that uses it.
    await context.audioWorklet.addModule(scopeUrl);
    await context.audioWorklet.addModule(serverUrl(GLUE_PATH));
    await context.audioWorklet.addModule(workletUrl);
    const options: DenoiseOptions = { ...assets, strength };
    node = new AudioWorkletNode(context, DENOISE_PROCESSOR, {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
      channelCount: 1,
      channelCountMode: "explicit",
      processorOptions: options,
    });
    void context.resume().catch(() => {});
    await modelReady(node);
    // A context the browser will not run would send silence.
    if (context.state !== "running")
      throw new Error("the noise-removal audio context is not running");
  } catch (err) {
    await close();
    throw err;
  }

  const worklet = node;
  const destination = new MediaStreamAudioDestinationNode(context, {
    channelCount: 1,
    channelCountMode: "explicit",
  });
  worklet.connect(destination);

  let troubled = false;
  const trouble = () => {
    if (troubled || closed) return;
    troubled = true;
    onTrouble();
  };
  worklet.port.onmessage = (event: MessageEvent<WorkletMessage>) => {
    const message = event.data;
    if (message.type === "failed") trouble();
    else if (message.type === "load" && isOverrun(message)) trouble();
  };
  worklet.onprocessorerror = trouble;
  // Suspended by the system mid-call (a headset pulled, a phone call):
  // start again as soon as it lets us.
  context.addEventListener("statechange", () => {
    if (!closed && context.state !== "running")
      void context.resume().catch(() => {});
  });
  // And if it does not come back, say so: a context standing still sends
  // silence. Its clock moves whenever it renders, muted or not, so a
  // muted microphone never looks like this.
  let seen = context.currentTime;
  let moved = performance.now();
  watch = window.setInterval(() => {
    const now = performance.now();
    if (context.currentTime !== seen) {
      seen = context.currentTime;
      moved = now;
    } else if (now - moved >= STALL_LIMIT_MS) trouble();
  }, STALL_CHECK_MS);

  const connect = async ({ track }: AudioProcessorOptions) => {
    source?.disconnect();
    source = context.createMediaStreamSource(new MediaStream([track]));
    source.connect(worklet);
  };

  return {
    name: DENOISE_PROCESSOR,
    processedTrack: destination.stream.getAudioTracks()[0],
    init: connect,
    // A new microphone track (another device, a reopened one) takes the
    // old one's place; the model and the track that is sent stay.
    restart: connect,
    destroy: close,
    setStrength: (value) => {
      const message: StrengthMessage = { strength: value };
      worklet.port.postMessage(message);
    },
  };
}
