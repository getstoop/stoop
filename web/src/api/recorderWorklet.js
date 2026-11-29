// The recorder's WAV path, on the audio thread (api/recorder.ts loads
// this file as an AudioWorklet module, so it is plain JavaScript and
// imports nothing). It hands the microphone's samples to the page in
// batches. The node is made with one mono channel, so the browser has
// already mixed the input down. Any message from the page asks for what
// is held; null answers that it has been sent.

const BATCH = 2048;

class PcmCollector extends AudioWorkletProcessor {
  constructor() {
    super();
    this.batch = new Float32Array(BATCH);
    this.filled = 0;
    this.port.onmessage = () => {
      this.flush();
      this.port.postMessage(null);
    };
  }

  flush() {
    if (this.filled === 0) return;
    this.port.postMessage(this.batch.slice(0, this.filled));
    this.filled = 0;
  }

  process(inputs) {
    const samples = inputs[0]?.[0];
    if (samples) {
      if (this.filled + samples.length > BATCH) this.flush();
      this.batch.set(samples, this.filled);
      this.filled += samples.length;
    }
    return true;
  }
}

registerProcessor("stoop-pcm-collector", PcmCollector);
