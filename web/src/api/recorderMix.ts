import { loudness, rmsOf } from "./micLevel";

// The sound of a clip that has a picture, in one AudioContext: every
// stream joined to it runs through a gain of its own into a one-channel
// destination, whose track is what the MediaRecorder is given beside the
// picture. A microphone is also joined to an analyser, for its level.
// The destination's track is there from the start and is silent until
// something is joined, so a clip is recorded the same way with a
// microphone, with a screen's own sound, with both or with neither.
// api/cameraRecorder.ts and api/screenRecorder.ts build on it.

// One stream joined to the mix.
export interface MixInput {
  // Silences the stream in the recording, or lets it through again; the
  // stream itself stays open.
  setMuted(muted: boolean): void;
  // Takes the stream out of the mix. Its tracks are the caller's to stop.
  remove(): void;
}

export interface RecorderMix {
  // The mixed sound, to record.
  track(): MediaStreamTrack;
  // Joins a stream's sound; metered, its level is the one level() reads.
  // Throws when the browser will not join the stream to the context.
  add(stream: MediaStream, metered?: boolean): MixInput;
  // The metered sound's level now, 0..1.
  level(): number;
  // Wakes a context that opened asleep.
  resume(): void;
  close(): void;
}

// Throws when the browser cannot build the graph; the context is the
// caller's until this returns, and the mix's from then on.
export function createRecorderMix(context: AudioContext): RecorderMix {
  const analyser = context.createAnalyser();
  analyser.fftSize = 2048;
  // One channel, as a voice clip has, for the same encoder: at a voice
  // clip's bitrate it refuses two.
  const mixed = new MediaStreamAudioDestinationNode(context, {
    channelCount: 1,
    channelCountMode: "explicit",
  });
  const samples = new Float32Array(analyser.fftSize);
  const nodes = new Set<AudioNode>();
  return {
    track: () => mixed.stream.getAudioTracks()[0],
    add: (stream, metered = false) => {
      const source = context.createMediaStreamSource(stream);
      const gain = context.createGain();
      source.connect(gain);
      gain.connect(mixed);
      if (metered) gain.connect(analyser);
      nodes.add(source).add(gain);
      return {
        setMuted: (muted) => {
          gain.gain.value = muted ? 0 : 1;
        },
        remove: () => {
          source.disconnect();
          gain.disconnect();
          nodes.delete(source);
          nodes.delete(gain);
        },
      };
    },
    level: () => {
      analyser.getFloatTimeDomainData(samples);
      return loudness(rmsOf(samples));
    },
    resume: () => {
      context.resume().catch(() => {});
    },
    close: () => {
      for (const node of nodes) node.disconnect();
      nodes.clear();
      context.close().catch(() => {});
    },
  };
}
