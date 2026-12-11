// Whether this computer keeps up with the noise-removal model, and what
// the model's worklet (denoiseWorklet.ts) and the page
// (denoiseProcessor.ts) say to each other. The worklet times every frame
// and reports a count per window; the page decides here, so the rule is
// one tested function. docs/architecture/voice.md → Noise removal.

// The model works at this rate and no other.
export const DENOISE_SAMPLE_RATE = 48_000;

// The name the worklet registers its processor under.
export const DENOISE_PROCESSOR = "stoop-denoise";

// A frame is 10 ms of sound, so that is all the time the model has for
// it: one that takes longer was late.
export const FRAME_BUDGET_MS = 10;

// The worklet reports once per this many frames run through the model:
// two seconds of sound. Frames of pure silence (a muted mic) go around
// the model and are not counted.
export const LOAD_WINDOW_FRAMES = 200;

// The share of late frames in one window at which the computer is not
// keeping up. A stray late frame (a page loading, a collection pause) is
// a click and stays far under it; a quarter of two seconds late is a
// voice breaking up, and will not get better by waiting.
export const LATE_SHARE = 0.25;

// One window as the worklet counted it.
export interface LoadReport {
  frames: number;
  late: number;
}

// What the page hands the worklet to start with: the WebAssembly binary,
// the model's weights, and how much noise to remove, in dB.
export interface DenoiseOptions {
  wasm: ArrayBuffer;
  weights: ArrayBuffer;
  strength: number;
}

// The page to the worklet: how much noise to remove from now on, in dB.
export interface StrengthMessage {
  strength: number;
}

// The worklet to the page.
export type WorkletMessage =
  // The model is running. startMs is how long it took to start.
  | { type: "ready"; startMs: number }
  // The model did not start, or stopped.
  | { type: "failed"; reason: string }
  | ({ type: "load" } & LoadReport);

export function isLate(frameMs: number): boolean {
  return frameMs > FRAME_BUDGET_MS;
}

// Whether a window says the computer cannot keep up.
export function isOverrun(report: LoadReport): boolean {
  return report.frames > 0 && report.late / report.frames >= LATE_SHARE;
}
