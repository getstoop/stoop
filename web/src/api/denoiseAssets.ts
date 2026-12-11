import { serverUrl } from "./origin";
import { isDesktop } from "./platform";

// The noise-removal model's files, served by this server and nobody
// else (docs/architecture/voice.md → The noise-removal model): whether
// they can be used here at all, and fetching them. They are build
// outputs a server may lack, and a missing one comes back as the app's
// page with a 200, so every answer is judged by its content type.

const GLUE = { path: "/denoise/df.js", type: "text/javascript" };
const WASM = { path: "/denoise/df_bg.wasm", type: "application/wasm" };
const WEIGHTS = {
  path: "/denoise/DeepFilterNet3_onnx.tar.gz",
  type: "application/gzip",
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
  audioWorklet: boolean;
  webAssembly: boolean;
}

export function canRunDenoise(environment: DenoiseEnvironment): boolean {
  return (
    (environment.chromium || environment.desktop) &&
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

// Whether a Content-Type header is the type wanted, parameters aside.
export function isType(header: string | null, type: string): boolean {
  return header?.split(";")[0].trim().toLowerCase() === type;
}

function environment(): DenoiseEnvironment {
  const brands =
    typeof navigator === "undefined"
      ? undefined
      : (navigator as { userAgentData?: { brands?: unknown } }).userAgentData
          ?.brands;
  return {
    chromium: namesChromium(brands),
    desktop: isDesktop(),
    audioWorklet: typeof AudioWorkletNode === "function",
    webAssembly: typeof WebAssembly === "object",
  };
}

async function served(file: { path: string; type: string }): Promise<boolean> {
  const response = await fetch(serverUrl(file.path), { method: "HEAD" });
  return response.ok && isType(response.headers.get("Content-Type"), file.type);
}

let available: Promise<boolean> | null = null;
let known = false;

// The answer of denoiseAvailable, for whoever cannot wait for it: false
// until it has been asked and has said yes.
export function denoiseKnown(): boolean {
  return known;
}

// Whether noise removal can be offered: the browser can run it and this
// server has the files. Asked once per page; the files are asked for by
// their headers alone.
export function denoiseAvailable(): Promise<boolean> {
  available ??= (async () => {
    if (!canRunDenoise(environment())) return false;
    try {
      const found = await Promise.all([GLUE, WASM, WEIGHTS].map(served));
      known = found.every(Boolean);
      return known;
    } catch {
      return false;
    }
  })();
  return available;
}

// One file's bytes, telling onBytes as they arrive.
async function download(
  file: { path: string; type: string },
  onBytes: (received: number, total: number) => void,
): Promise<ArrayBuffer> {
  const response = await fetch(serverUrl(file.path));
  if (!response.ok || !isType(response.headers.get("Content-Type"), file.type))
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
// is, from 0 to 1. A failed download is forgotten, so the next ask tries
// again.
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
