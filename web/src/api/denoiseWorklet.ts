// The noise-removal model, on the audio thread: an audio worklet that
// runs every 10 ms of the microphone through DeepFilterNet
// (docs/architecture/voice.md → Noise removal). The page
// (denoiseProcessor.ts) adds three modules to the scope in order: the
// stand-ins the glue needs (denoiseWorkletScope.ts), the glue itself
// (public/denoise-glue.js) and this one. It hands over the binary and
// the weights when it makes the node, since this scope cannot fetch.
import { FrameBuffer } from "./denoiseFrames";
import { type DenoiseGlue, glue } from "./denoiseGlue";
import {
  DENOISE_PROCESSOR,
  DENOISE_SAMPLE_RATE,
  type DenoiseOptions,
  isLate,
  LOAD_WINDOW_FRAMES,
  type StrengthMessage,
  type WorkletMessage,
} from "./denoiseLoad";

// What an audio worklet's scope provides; TypeScript's DOM types leave
// these out.
declare const sampleRate: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(
  name: string,
  processor: new (options: {
    processorOptions: DenoiseOptions;
  }) => AudioWorkletProcessor,
): void;

function isSilent(frame: Float32Array): boolean {
  for (const sample of frame) if (sample !== 0) return false;
  return true;
}

class DenoiseProcessor extends AudioWorkletProcessor {
  private buffer: FrameBuffer | null = null;
  private frames = 0;
  private late = 0;

  constructor(options: { processorOptions: DenoiseOptions }) {
    super();
    const { wasm, weights, strength } = options.processorOptions;
    try {
      if (sampleRate !== DENOISE_SAMPLE_RATE)
        throw new Error(`the context runs at ${sampleRate} Hz`);
      const started = Date.now();
      const df = glue();
      df.initSync(wasm);
      const model = df.df_create(new Uint8Array(weights), strength);
      const frameLength = df.df_get_frame_length(model);
      // The model's first frame is its slowest by far (over 10 ms where
      // the rest take under one), so it is spent here, on silence, and
      // not on the first sound.
      df.df_process_frame(model, new Float32Array(frameLength));
      this.buffer = new FrameBuffer(frameLength, (frame) =>
        this.run(df, model, frame),
      );
      this.port.onmessage = (event: MessageEvent<StrengthMessage>) =>
        df.df_set_atten_lim(model, event.data.strength);
      this.say({ type: "ready", startMs: Date.now() - started });
    } catch (err) {
      this.say({ type: "failed", reason: String(err) });
    }
  }

  // One frame through the model, timed. A frame of pure silence is a
  // muted microphone: it goes around the model, which costs nothing and
  // comes out as the same silence.
  private run(
    df: DenoiseGlue,
    model: number,
    frame: Float32Array,
  ): Float32Array {
    if (isSilent(frame)) return frame;
    // The scope has no finer clock than this one.
    const started = Date.now();
    const cleaned = df.df_process_frame(model, frame);
    if (isLate(Date.now() - started)) this.late++;
    if (++this.frames === LOAD_WINDOW_FRAMES) {
      this.say({ type: "load", frames: this.frames, late: this.late });
      this.frames = 0;
      this.late = 0;
    }
    return cleaned;
  }

  private say(message: WorkletMessage) {
    this.port.postMessage(message);
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const output = outputs[0]?.[0];
    if (!this.buffer || !output) return this.buffer !== null;
    try {
      this.buffer.push(inputs[0]?.[0], output);
    } catch (err) {
      this.buffer = null;
      this.say({ type: "failed", reason: String(err) });
    }
    return this.buffer !== null;
  }
}

registerProcessor(DENOISE_PROCESSOR, DenoiseProcessor);
