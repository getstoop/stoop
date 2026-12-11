// Loaded into the noise-removal worklet's scope between its two other
// modules (src/api/denoiseProcessor.ts). The model's glue is a build
// output served at /denoise/df.js, and a worklet can only reach a module
// by a static import, which Vite will not leave alone in a file it
// builds (its dev server refuses an import from public/). So this file
// is served as it is, imports the glue, and leaves it where the worklet
// (src/api/denoiseGlue.ts) finds it. On a server without the model the
// import fails, this module fails to load, and the page falls back.
import * as glue from "/denoise/df.js";

globalThis.stoopDenoiseGlue = glue;
