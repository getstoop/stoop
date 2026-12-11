// Plays the microphone check's recorded test (api/deviceCheck.ts): the
// samples the loopback's far end received, as they are, through the
// output the call plays through, as the join and leave cues do
// (api/voiceCues.ts). A buffer source cannot pause, so a pause stops it
// and remembers where, and the next play starts a new one from there.

// AudioContext.setSinkId is Chromium's alone and not in TypeScript's
// DOM types; where it is missing the test plays through the default.
type SinkContext = AudioContext & {
  sinkId?: unknown;
  setSinkId?: (deviceId: string) => Promise<void>;
};

export interface MicPlayback {
  // Starts from where it was paused, or from the start after the end.
  // output is the call's output device as LiveKit names it.
  play: (output: string | undefined) => Promise<void>;
  pause: () => void;
  playing: () => boolean;
  positionMs: () => number;
  durationMs: number;
  close: () => void;
}

// onChange is called when it starts, pauses or reaches the end.
export function createMicPlayback(
  context: AudioContext,
  samples: Float32Array,
  onChange: () => void,
): MicPlayback {
  const buffer = context.createBuffer(1, samples.length, context.sampleRate);
  buffer.getChannelData(0).set(samples);
  let node: AudioBufferSourceNode | null = null;
  // Where the playback was when it last started or stopped, in seconds,
  // and the context's time at that start.
  let offset = 0;
  let startedAt = 0;
  let closed = false;

  const position = () =>
    node
      ? Math.min(buffer.duration, offset + (context.currentTime - startedAt))
      : offset;
  const halt = () => {
    const playing = node;
    if (!playing) return;
    node = null;
    playing.onended = null;
    playing.stop();
    playing.disconnect();
  };

  return {
    durationMs: buffer.duration * 1000,
    playing: () => node !== null,
    positionMs: () => position() * 1000,
    play: async (output) => {
      if (closed || node) return;
      const sink = !output || output === "default" ? "" : output;
      const out: SinkContext = context;
      // A sink that will not take plays where it is.
      if (out.setSinkId && out.sinkId !== sink)
        await out.setSinkId(sink).catch(() => {});
      await context.resume().catch(() => {});
      if (closed || node) return;
      if (offset >= buffer.duration) offset = 0;
      const next = context.createBufferSource();
      next.buffer = buffer;
      next.connect(context.destination);
      next.onended = () => {
        if (node !== next) return;
        node = null;
        next.disconnect();
        offset = 0;
        onChange();
      };
      startedAt = context.currentTime;
      next.start(0, offset);
      node = next;
      onChange();
    },
    pause: () => {
      if (!node) return;
      offset = position();
      halt();
      onChange();
    },
    close: () => {
      closed = true;
      halt();
    },
  };
}
