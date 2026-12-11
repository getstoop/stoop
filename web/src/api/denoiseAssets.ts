import { serverUrl } from "./origin";
import { isDesktop } from "./platform";

// The noise-removal model's files, served by this server and nobody
// else (docs/architecture/voice.md → The noise-removal model): whether
// they can be used here at all, and fetching them. They are build
// outputs a server may lack, and a missing one comes back as the app's
// page with a 200, so every answer is judged by its content type.

// Each file with the types it may come as. The server takes a file's
// type from its host's registry, which on some systems still gives the
// older names for JavaScript and gzip.
interface ModelFile {
  path: string;
  types: readonly string[];
}

const GLUE: ModelFile = {
  path: "/denoise/df.js",
  types: ["text/javascript", "application/javascript"],
};
const WASM: ModelFile = {
  path: "/denoise/df_bg.wasm",
  types: ["application/wasm"],
};
const WEIGHTS: ModelFile = {
  path: "/denoise/DeepFilterNet3_onnx.tar.gz",
  types: ["application/gzip", "application/x-gzip"],
};

export interface DenoiseAssets {
  wasm: ArrayBuffer;
  weights: ArrayBuffer;
}

// What noise removal needs of the browser.
export interface DenoiseEnvironment {
  // A Chromium browser, by its own account of its brands.
  chromium: boolean;
  // The desktop app, which is Chromium whatever it says.
  desktop: boolean;
  // A phone or tablet browser, by the same account.
  mobile: boolean;
  audioWorklet: boolean;
  webAssembly: boolean;
}

// Computers only, for now: a phone's Chromium could run the model, but
// the download and the wording were decided with computers in mind.
export function canRunDenoise(environment: DenoiseEnvironment): boolean {
  return (
    (environment.desktop || (environment.chromium && !environment.mobile)) &&
    environment.audioWorklet &&
    environment.webAssembly
  );
}

// Whether a list of browser brands (navigator.userAgentData.brands, which
// only Chromium browsers have) names Chromium.
export function namesChromium(brands: unknown): boolean {
  if (!Array.isArray(brands)) return false;
  return brands.some(
    (entry: { brand?: unknown } | null) => entry?.brand === "Chromium",
  );
}

// Whether a Content-Type header is one of the types wanted, parameters
// aside.
export function isType(
  header: string | null,
  types: readonly string[],
): boolean {
  const type = header?.split(";")[0].trim().toLowerCase();
  return type !== undefined && types.includes(type);
}

function environment(): DenoiseEnvironment {
  const agent =
    typeof navigator === "undefined"
      ? undefined
      : (
          navigator as {
            userAgentData?: { brands?: unknown; mobile?: unknown };
          }
        ).userAgentData;
  return {
    chromium: namesChromium(agent?.brands),
    desktop: isDesktop(),
    mobile: agent?.mobile === true,
    audioWorklet: typeof AudioWorkletNode === "function",
    webAssembly: typeof WebAssembly === "object",
  };
}

// Whether the server has a file. A server without it answers with the
// app's page, which is a no; a server in trouble (or none reached) is
// not an answer, and throws.
async function served(file: ModelFile): Promise<boolean> {
  const response = await fetch(serverUrl(file.path), { method: "HEAD" });
  if (response.status >= 500)
    throw new Error(`${file.path}: ${response.status}`);
  return (
    response.ok && isType(response.headers.get("Content-Type"), file.types)
  );
}

let available: Promise<boolean> | null = null;
let known = false;
let found = () => {};

// Runs heard each time a probe finds the files: the call applies a
// stored "on" then, which matters when the probe at its start got no
// answer and a later one (the menu opening) did.
export function onDenoiseFound(heard: () => void) {
  found = heard;
}

// The answer of denoiseAvailable, for whoever cannot wait for it: false
// until it has been asked and has said yes.
export function denoiseKnown(): boolean {
  return known;
}

// Whether noise removal can be offered: the browser can run it and this
// server has the files, which are asked for by their headers alone. An
// answer is kept for the page's life. A probe that got no answer (the
// network, a server in trouble) reads as no and is not kept, so the
// next ask, at the next call or the next opening of the menu, tries
// again.
export function denoiseAvailable(): Promise<boolean> {
  if (available) return available;
  if (!canRunDenoise(environment())) {
    available = Promise.resolve(false);
    return available;
  }
  const asking = Promise.all([GLUE, WASM, WEIGHTS].map(served)).then(
    (answers) => {
      known = answers.every(Boolean);
      if (known) found();
      return known;
    },
    () => {
      if (available === asking) available = null;
      return false;
    },
  );
  available = asking;
  return asking;
}

// One file's bytes, telling onBytes as they arrive. A plain fetch, so
// the browser's own HTTP cache does the keeping: the server sends these
// files `no-cache` with an ETag, and a browser that holds a file
// revalidates it and gets a 304 instead of the bytes.
async function download(
  file: ModelFile,
  onBytes: (received: number, total: number) => void,
): Promise<ArrayBuffer> {
  const response = await fetch(serverUrl(file.path));
  if (!response.ok || !isType(response.headers.get("Content-Type"), file.types))
    throw new Error(`${file.path} is not on this server`);
  const total = Number(response.headers.get("Content-Length")) || 0;
  if (!response.body) return response.arrayBuffer();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
    onBytes(received, total);
  }
  const bytes = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes.buffer;
}

let assets: Promise<DenoiseAssets> | null = null;

// The binary and the weights, fetched the first time they are wanted and
// kept for the page's life. onProgress hears how far along the download
// is, from just above 0 to 1, once both sizes are known. A failed
// download is forgotten, so the next ask tries again.
export function loadDenoiseAssets(
  onProgress: (fraction: number) => void,
): Promise<DenoiseAssets> {
  if (assets) return assets;
  const progress = [
    { received: 0, total: 0 },
    { received: 0, total: 0 },
  ];
  const report = (index: number) => (received: number, total: number) => {
    progress[index] = { received, total };
    // No fraction until both sizes are known.
    if (progress.some((file) => file.total === 0)) return;
    const done = progress[0].received + progress[1].received;
    onProgress(Math.min(1, done / (progress[0].total + progress[1].total)));
  };
  const loading = Promise.all([
    download(WASM, report(0)),
    download(WEIGHTS, report(1)),
  ]).then(([wasm, weights]) => ({ wasm, weights }));
  assets = loading;
  loading.catch(() => {
    if (assets === loading) assets = null;
  });
  return loading;
}
