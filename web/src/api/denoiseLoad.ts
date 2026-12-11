// Whether this computer keeps up with the noise-removal model, and what
// the model's worklet (denoiseWorklet.ts) and the page
// (denoiseProcessor.ts) say to each other. The worklet times every frame
// and reports a count per window; the page decides here, so the rule is
// one tested function. docs/architecture/voice.md → Noise removal.

// The model works at this rate and no other.
export const DENOISE_SAMPLE_RATE = 48_000;

// The name the worklet registers its processor under.
export const DENOISE_PROCESSOR = "stoop-denoise";

// How long the model may take over one frame before the frame counts as
// late. A frame is 10 ms of sound, but that is not the budget: the model
// runs inside one of the browser's 128-sample render callbacks, and the
// audio device asks for those every few milliseconds, so a frame that
// takes most of 10 ms has already made the context miss callbacks and
// drop sound. Half the frame is the line: well above what a machine
// that keeps up takes (under 1 ms where measured), and low enough that
// a machine breaking up trips it.
export const FRAME_BUDGET_MS = 5;

// The page checks this often that the model's context is still
// rendering, and falls back when it has stood still this long. A
// context that stops (its output device gone, the system holding it)
// sends silence and no load reports, so nothing else would notice.
export const STALL_CHECK_MS = 1_000;
export const STALL_LIMIT_MS = 3_000;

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
