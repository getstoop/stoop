import type { AudioProcessorOptions } from "livekit-client";
import { loadDenoiseAssets } from "./denoiseAssets";
import { type DenoiseProcessor, startDenoise } from "./denoiseProcessor";
import {
  borrowOutgoingMic,
  type NoiseRemoval,
  outgoingMicCapture,
} from "./outgoingMic";
import { openInput, stopTracks } from "./recorder";

// The outgoing microphone for the microphone check, built as the call
// builds its own: a capture asking for what the call asks for
// (api/outgoingMic.ts) and, where the call runs the noise-removal
// model, a model of its own at the stored strength
// (api/denoiseProcessor.ts). A capture of its own, never the call's
// track: the check mutes the person to the room, and a muted track
// carries silence. It is borrowed from the call like the level test's
// (api/micTest.ts): the call takes it back before it reopens the
// microphone with other settings.
// docs/architecture/voice.md → The camera and microphone check.

// The microphone could not be opened; cause is the browser's own error.
export class MicOpenError extends Error {
  constructor(readonly cause: unknown) {
    super("the microphone could not be opened");
  }
}

export interface MicCheckSource {
  // What the call would send.
  track: MediaStreamTrack;
  stop: () => void;
}

export interface MicCheckSourceOptions {
  deviceId: string | undefined;
  capture: NoiseRemoval;
  // Whether to run the model, and how hard.
  model: boolean;
  strength: number;
  // The microphone went away under the check: unplugged, or taken back
  // by the call. The source is already stopped.
  onLost: () => void;
  // The model stopped or cannot keep up (api/denoiseLoad.ts).
  onTrouble: () => void;
  // Aborted when the test is over before the source has opened: the
  // microphone is let go at once, not when the model has started.
  signal: AbortSignal;
}

export async function openMicCheckSource(
  options: MicCheckSourceOptions,
): Promise<MicCheckSource> {
  let stopped = false;
  let stream: MediaStream | null = null;
  let processor: DenoiseProcessor | null = null;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    returned();
    options.signal.removeEventListener("abort", stop);
    processor?.destroy().catch(() => {});
    if (stream) stopTracks(stream);
  };
  const lost = () => {
    if (stopped) return;
    stop();
    options.onLost();
  };
  const returned = borrowOutgoingMic(lost);
  options.signal.addEventListener("abort", stop);
  try {
    stream = await openInput(
      "audio",
      outgoingMicCapture(options.capture),
      options.deviceId,
      false,
    ).catch((err) => {
      throw new MicOpenError(err);
    });
    const microphone = stream.getAudioTracks()[0];
    if (stopped) {
      stopTracks(stream);
      throw new Error("the microphone was taken back");
    }
    microphone.addEventListener("ended", lost);
    if (!options.model) {
      return { track: microphone, stop };
    }
    // Already fetched: the call is running the model.
    const assets = await loadDenoiseAssets(() => {});
    const model = await startDenoise(
      assets,
      options.strength,
      options.onTrouble,
    );
    processor = model;
    if (stopped) {
      await model.destroy();
      throw new Error("the microphone was taken back");
    }
    // The processor connects whatever track it is handed and reads
    // nothing else of the options.
    await model.init({ track: microphone } as AudioProcessorOptions);
    if (!model.processedTrack) throw new Error("the model made no track");
    return { track: model.processedTrack, stop };
  } catch (err) {
    stop();
    throw err;
  }
}
