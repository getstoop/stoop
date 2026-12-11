import { describe, expect, it } from "vitest";
import { FrameBuffer, QUIET_FRAMES, SilenceGate } from "./denoiseFrames";

const FRAME = 480;
const BLOCK = 128;

// Runs blocks of a counting signal (1, 2, 3, …) through a buffer and
// returns everything that came out, in order.
function run(
  buffer: FrameBuffer,
  blocks: number,
  blockLength = BLOCK,
): Float32Array {
  const out = new Float32Array(blocks * blockLength);
  let next = 1;
  for (let block = 0; block < blocks; block++) {
    const input = new Float32Array(blockLength);
    for (let index = 0; index < blockLength; index++) input[index] = next++;
    const start = block * blockLength;
    buffer.push(input, out.subarray(start, start + blockLength));
  }
  return out;
}

describe("SilenceGate", () => {
  const silence = new Float32Array(FRAME);
  const sound = new Float32Array(FRAME).fill(0.1);

  it("lets silence around a model that has heard nothing", () => {
    const gate = new SilenceGate();
    expect(gate.skips(silence)).toBe(true);
  });

  it("never lets sound around the model", () => {
    const gate = new SilenceGate();
    expect(gate.skips(sound)).toBe(false);
    const faint = new Float32Array(FRAME);
    faint[FRAME - 1] = 1e-7;
    expect(gate.skips(faint)).toBe(false);
  });

  it("drains the model after sound before going around it", () => {
    // A model that gives back what it was handed two frames ago, as the
    // real one holds sound inside itself.
    const held = [new Float32Array(FRAME), new Float32Array(FRAME)];
    const model = (frame: Float32Array) => {
      held.push(frame.slice());
      return held.shift() as Float32Array;
    };
    const gate = new SilenceGate();
    const run = (frame: Float32Array) =>
      gate.skips(frame) ? frame : model(frame);
    run(sound);
    run(sound);
    // Muted: the sound still inside comes out now, during the mute.
    const during = [];
    for (let count = 0; count < QUIET_FRAMES + 5; count++)
      during.push(run(silence)[0]);
    expect(during.slice(0, 2)).toEqual([sound[0], sound[0]]);
    expect(during.slice(2).every((sample) => sample === 0)).toBe(true);
    // Unmuted: nothing from before the mute is left to come out.
    const after = [run(sound)[0], run(sound)[0], run(sound)[0]];
    expect(after).toEqual([0, 0, sound[0]]);
  });

  it("goes around the model only after enough silence in a row", () => {
    const gate = new SilenceGate();
    gate.skips(sound);
    for (let count = 0; count < QUIET_FRAMES; count++)
      expect(gate.skips(silence)).toBe(false);
    expect(gate.skips(silence)).toBe(true);
    // Sound starts the count again.
    gate.skips(sound);
    expect(gate.skips(silence)).toBe(false);
  });
});

describe("FrameBuffer", () => {
  it("hands the model whole frames, in order", () => {
    const frames: number[][] = [];
    const buffer = new FrameBuffer(FRAME, (frame) => {
      frames.push([frame[0], frame[FRAME - 1], frame.length]);
      return frame.slice();
    });
    run(buffer, 15); // 1920 samples: four frames exactly
    expect(frames).toEqual([
      [1, 480, FRAME],
      [481, 960, FRAME],
      [961, 1440, FRAME],
      [1441, 1920, FRAME],
    ]);
  });

  it("drops and repeats nothing across many blocks", () => {
    const buffer = new FrameBuffer(FRAME, (frame) => frame.slice());
    const out = run(buffer, 5000);
    const first = out.findIndex((sample) => sample !== 0);
    // Silent while the first frame fills, then one block more.
    expect(first).toBe(4 * BLOCK);
    for (let index = first; index < out.length; index++) {
      if (out[index] !== index - first + 1)
        throw new Error(`sample ${index} is ${out[index]}`);
    }
    expect(buffer.underruns).toBe(0);
  });

  it("keeps the model's own output, not its input", () => {
    const buffer = new FrameBuffer(FRAME, (frame) =>
      frame.map((sample) => -sample),
    );
    const out = run(buffer, 20);
    expect(out[4 * BLOCK]).toBe(-1);
    expect(out[4 * BLOCK + 700]).toBe(-701);
  });

  it("reads a missing input as silence", () => {
    let frames = 0;
    const buffer = new FrameBuffer(FRAME, (frame) => {
      frames++;
      expect(frame.every((sample) => sample === 0)).toBe(true);
      return frame.slice();
    });
    const output = new Float32Array(BLOCK).fill(9);
    for (let block = 0; block < 30; block++) buffer.push(undefined, output);
    expect(frames).toBe(8);
    expect(output.every((sample) => sample === 0)).toBe(true);
    expect(buffer.underruns).toBe(0);
  });

  it("never runs dry for other block sizes that fit a frame", () => {
    for (const blockLength of [64, 128, 256, 441, 480]) {
      const buffer = new FrameBuffer(FRAME, (frame) => frame.slice());
      const out = run(buffer, 2000, blockLength);
      const first = out.findIndex((sample) => sample !== 0);
      for (let index = first; index < out.length; index++) {
        if (out[index] !== index - first + 1)
          throw new Error(`block ${blockLength}: sample ${index}`);
      }
      expect(buffer.underruns).toBe(0);
    }
  });
});
