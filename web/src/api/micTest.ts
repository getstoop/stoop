import { IDLE_MIC_LEVEL, rmsOf, stepMicLevel } from "./micLevel";
import { outgoingMicCapture } from "./outgoingMic";
import { openInput, stopTracks } from "./recorder";
import { describeMediaError } from "./voice";
import { SAMPLE_MS } from "./voiceLevel";

// The microphone menu's level test while you are muted. The call's own
// meter reads the published track (voiceLevel.ts), which a mute silences
// and which keeps its old device until you unmute, so the test opens the
// chosen device itself: a capture of its own, asking for exactly what
// the call asks for (outgoingMic.ts), measured by the same arithmetic
// as the call's meter (micLevel.ts). The capture feeds an analyser and
// nothing else: it is never handed to LiveKit and never connected to the
// context's output, so nobody, you included, hears it.
//
// Returns the stop, which is safe to call at any moment, before the
// device has opened included: a capture that arrives after its stop is
// closed on arrival.
export function startMicTest(
  deviceId: string | undefined,
  onLevel: (level: number) => void,
  onError: (message: string) => void,
): () => void {
  let stopped = false;
  let close = () => {};
  openInput("audio", outgoingMicCapture("off"), deviceId, false).then(
    (stream) => {
      if (stopped) {
        stopTracks(stream);
        return;
      }
      let context: AudioContext;
      let source: MediaStreamAudioSourceNode;
      let analyser: AnalyserNode;
      try {
        context = new AudioContext();
        source = context.createMediaStreamSource(stream);
        analyser = context.createAnalyser();
      } catch (err) {
        stopTracks(stream);
        onError(describeMediaError(err, "Microphone"));
        return;
      }
      // The call's meter's window (voiceLevel.ts), so the two read alike.
      analyser.fftSize = 512;
      source.connect(analyser);
      // Opened from a click, so the page may start sound; an analyser
      // reads nothing from a suspended context.
      context.resume().catch(() => {});
      const samples = new Float32Array(analyser.fftSize);
      let state = IDLE_MIC_LEVEL;
      const timer = window.setInterval(() => {
        analyser.getFloatTimeDomainData(samples);
        // Not the ring's decision: the test shows no quiet hint.
        state = stepMicLevel(state, rmsOf(samples), false, performance.now());
        onLevel(state.level);
      }, SAMPLE_MS);
      close = () => {
        clearInterval(timer);
        source.disconnect();
        context.close().catch(() => {});
        stopTracks(stream);
      };
    },
    (err) => {
      if (!stopped) onError(describeMediaError(err, "Microphone"));
    },
  );
  return () => {
    stopped = true;
    close();
  };
}
