// Sample arithmetic for the recorder's WAV path (api/recorder.ts), where
// the browser cannot encode a voice clip itself: bringing the audio
// context's rate down to the file's, and floats to 16-bit PCM. Pure, so
// recorderPcm.test.ts holds it.

// A second-order low-pass section (RBJ cookbook), run sample by sample
// with its own memory.
function lowPass(sampleRate: number, cutoff: number, quality: number) {
  const omega = (2 * Math.PI * cutoff) / sampleRate;
  const alpha = Math.sin(omega) / (2 * quality);
  const cos = Math.cos(omega);
  const norm = 1 + alpha;
  const b0 = (1 - cos) / 2 / norm;
  const b1 = (1 - cos) / norm;
  const a1 = (-2 * cos) / norm;
  const a2 = (1 - alpha) / norm;
  let in1 = 0;
  let in2 = 0;
  let out1 = 0;
  let out2 = 0;
  return (sample: number) => {
    const out = b0 * sample + b1 * in1 + b0 * in2 - a1 * out1 - a2 * out2;
    in2 = in1;
    in1 = sample;
    out2 = out1;
    out1 = out;
    return out;
  };
}

// The two sections of a fourth-order Butterworth filter.
const BUTTERWORTH_Q = [0.5412, 1.3066];
// The cutoff as a share of the new rate: under its half, so most of what
// would fold back is gone before samples are dropped.
const CUTOFF = 0.4;

// A downsampler for a stream handed over in chunks: low-pass, then one
// sample every fromRate/toRate, read between its neighbours. It keeps
// its place across chunks, so the cuts between them cannot be heard.
// At the same rate or a lower one it changes nothing.
export function createDownsampler(
  fromRate: number,
  toRate: number,
): (chunk: Float32Array) => Float32Array {
  if (fromRate <= toRate) return (chunk) => chunk;
  const step = fromRate / toRate;
  const stages = BUTTERWORTH_Q.map((quality) =>
    lowPass(fromRate, toRate * CUTOFF, quality),
  );
  // Where the next output falls, in input samples from the chunk's
  // start; negative when it lies between the last chunk's end and this
  // one's first sample.
  let position = 0;
  let last = 0;
  return (chunk) => {
    const length = chunk.length;
    if (length === 0) return chunk;
    const filtered = new Float32Array(length);
    for (let index = 0; index < length; index++) {
      let sample = chunk[index];
      for (const stage of stages) sample = stage(sample);
      filtered[index] = sample;
    }
    const out = new Float32Array(Math.ceil((length - position) / step) + 1);
    let count = 0;
    // An output needs the sample after it, which for the chunk's last
    // one has not arrived: it waits for the next chunk.
    while (position < length - 1) {
      const index = Math.floor(position);
      const before = index < 0 ? last : filtered[index];
      out[count++] =
        before + (filtered[index + 1] - before) * (position - index);
      position += step;
    }
    position -= length;
    last = filtered[length - 1];
    return out.subarray(0, count);
  };
}

// Floats in -1..1 as 16-bit PCM, clipped at full scale.
export function toPcm16(samples: Float32Array): Int16Array {
  const pcm = new Int16Array(samples.length);
  for (let index = 0; index < samples.length; index++) {
    const sample = Math.max(-1, Math.min(1, samples[index]));
    pcm[index] = Math.round(sample < 0 ? sample * 32768 : sample * 32767);
  }
  return pcm;
}

// Chunks end to end as one array, cut off at maxSamples: what arrived
// between the limit and the stop is not kept.
export function joinPcm(
  chunks: Int16Array[],
  maxSamples = Number.POSITIVE_INFINITY,
): Int16Array {
  let length = 0;
  for (const chunk of chunks) length += chunk.length;
  length = Math.max(0, Math.min(length, Math.floor(maxSamples)));
  const joined = new Int16Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    if (offset >= length) break;
    const part = chunk.subarray(0, length - offset);
    joined.set(part, offset);
    offset += part.length;
  }
  return joined;
}
