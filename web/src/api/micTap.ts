import { joinSamples } from "./deviceCheckRules";
// The clip recorder's collector (its WAV path): a file of its own in the
// build, as the page's policy wants of worklet code.
import workletUrl from "./recorderWorklet.js?url&no-inline";

// Keeps what a track plays as samples, as they are: the far end of the
// microphone check's loopback (api/micLoopback.ts), so that playing the
// test again plays exactly what was received. A worklet hands the
// samples over uncompressed; a MediaRecorder would encode them a second
// time. Held in memory and nowhere else.

// The name recorderWorklet.js registers itself under.
const COLLECTOR = "stoop-pcm-collector";
// How long a stop waits for the worklet's last samples.
const FLUSH_MS = 500;

export interface MicTap {
  // Keeps samples from now on; what arrived before is not kept.
  start: () => void;
  // Stops keeping and resolves with what was kept, no more than
  // maxSamples of it.
  stop: () => Promise<Float32Array>;
  close: () => void;
}

export async function openMicTap(
  context: AudioContext,
  track: MediaStreamTrack,
  maxSamples: number,
): Promise<MicTap> {
  await context.audioWorklet.addModule(workletUrl);
  const stream = new MediaStream([track]);
  // Chromium plays a track that came off a peer connection into Web
  // Audio only while a media element also holds it; this one is silent.
  const element = new Audio();
  element.muted = true;
  element.srcObject = stream;
  element.play().catch(() => {});
  const source = context.createMediaStreamSource(stream);
  // One mono channel, as the microphone is sent.
  const node = new AudioWorkletNode(context, COLLECTOR, {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    channelCount: 1,
    channelCountMode: "explicit",
    channelInterpretation: "speakers",
  });
  const chunks: Float32Array[] = [];
  let keeping = false;
  let flushed: (() => void) | null = null;
  node.port.onmessage = (event: MessageEvent<Float32Array | null>) => {
    if (!event.data) flushed?.();
    else if (keeping) chunks.push(event.data);
  };
  source.connect(node);
  // Its output is silence; joined to the output so that every browser
  // keeps running it.
  node.connect(context.destination);
  return {
    start: () => {
      keeping = true;
    },
    stop: async () => {
      await new Promise<void>((resolve) => {
        flushed = resolve;
        setTimeout(resolve, FLUSH_MS);
        node.port.postMessage(null);
      });
      keeping = false;
      return joinSamples(chunks, maxSamples);
    },
    close: () => {
      keeping = false;
      chunks.length = 0;
      node.port.onmessage = null;
      source.disconnect();
      node.disconnect();
      element.srcObject = null;
    },
  };
}
