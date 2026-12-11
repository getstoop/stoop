// The noise-removal model's glue, as wasm-bindgen writes it for the
// `web` target and the server serves it at /denoise/df.js
// (docs/architecture/voice.md → The noise-removal model): only what
// denoiseWorklet.ts uses of it. The file is a build output that may not
// be there, so nothing here imports it. public/denoise-glue.js does, in
// the worklet's scope, and leaves it where glue() finds it.
export interface DenoiseGlue {
  // Compiles the binary where it is called and readies the functions
  // below.
  initSync(binary: BufferSource): unknown;
  // Starts a model from its weights (the .tar.gz as bytes) with a limit
  // on how much it may remove, in dB. Returns the model's handle.
  df_create(weights: Uint8Array, limitDb: number): number;
  // The samples in one frame.
  df_get_frame_length(model: number): number;
  df_set_atten_lim(model: number, limitDb: number): void;
  // One frame in, the cleaned frame out, as a new array.
  df_process_frame(model: number, frame: Float32Array): Float32Array;
}

export function glue(): DenoiseGlue {
  const found = (globalThis as { stoopDenoiseGlue?: DenoiseGlue })
    .stoopDenoiseGlue;
  if (!found) throw new Error("the noise-removal glue is not loaded");
  return found;
}
