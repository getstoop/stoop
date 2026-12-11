// The noise-removal model works on whole frames (480 samples, 10 ms at
// 48 kHz) and the browser hands an audio worklet smaller blocks (128), so
// the worklet (denoiseWorklet.ts) buffers in and out through this. Pure,
// so the arithmetic is tested without a browser: every sample that goes
// in comes out once, in order, a fixed delay later.

// Processes one full frame and returns as many samples. It may return a
// new array each call; the frame handed to it is reused afterwards.
export type ProcessFrame = (frame: Float32Array) => Float32Array;

// How many silent frames in a row still go through the model before
// silence goes around it: 100 ms, well past the few frames of sound the
// model holds inside itself.
export const QUIET_FRAMES = 10;

// Decides which frames may go around the model. A frame of pure zeros is
// a muted microphone, and running the model on it is wasted work. But
// the model holds the last few frames of sound inside itself, and going
// around it at once would keep them there to come out at the next
// unmute, so the first silent frames after sound still go through.
export class SilenceGate {
  // Starts open to silence: a model that has heard nothing holds nothing.
  private quiet = QUIET_FRAMES;

  // Whether this frame may skip the model.
  skips(frame: Float32Array): boolean {
    for (const sample of frame) {
      if (sample !== 0) {
        this.quiet = 0;
        return false;
      }
    }
    if (this.quiet >= QUIET_FRAMES) return true;
    this.quiet++;
    return false;
  }
}

export class FrameBuffer {
  // Blocks that found too little processed audio to fill them and went
  // out silent. Stays 0 for blocks no longer than a frame.
  underruns = 0;

  private readonly frame: Float32Array;
  private filled = 0;
  // Processed samples waiting to go out, as a ring.
  private readonly ring: Float32Array;
  private readAt = 0;
  private writeAt = 0;
  private waiting = 0;
  private started = false;

  constructor(
    frameLength: number,
    private readonly process: ProcessFrame,
  ) {
    this.frame = new Float32Array(frameLength);
    this.ring = new Float32Array(frameLength * 4);
  }

  // One block in, one block out. A missing input is silence. Output
  // starts one block after the first frame is ready, which leaves enough
  // waiting that blocks which do not divide a frame never run dry.
  push(input: Float32Array | undefined, output: Float32Array) {
    const startedBefore = this.started;
    for (let index = 0; index < output.length; index++) {
      this.frame[this.filled++] = input ? input[index] : 0;
      if (this.filled < this.frame.length) continue;
      this.filled = 0;
      this.queue(this.process(this.frame));
      this.started = true;
    }
    if (!startedBefore) {
      output.fill(0);
      return;
    }
    if (this.waiting < output.length) {
      this.underruns++;
      output.fill(0);
      return;
    }
    for (let index = 0; index < output.length; index++) {
      output[index] = this.ring[this.readAt];
      this.readAt = (this.readAt + 1) % this.ring.length;
    }
    this.waiting -= output.length;
  }

  private queue(samples: Float32Array) {
    for (let index = 0; index < samples.length; index++) {
      this.ring[this.writeAt] = samples[index];
      this.writeAt = (this.writeAt + 1) % this.ring.length;
    }
    this.waiting += samples.length;
  }
}
