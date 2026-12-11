// What the browser is asked for when it opens the microphone you speak
// into: the call's track (voice.ts, both the join's own capture and any
// LiveKit opens later) and the microphone menu's level test while muted
// (micTest.ts). One definition, because the two must ask alike: the test
// has to sound like the call, and Chromium runs one processed capture
// per microphone: a second capture asking for different processing
// silently gets the first one's (seen in headless Chromium). Clips and
// recordings keep their own (recorder.ts).

// Whether Stoop removes background noise from your voice with its own
// model (api/voiceNoiseRemoval.ts). "off" is the browser's own voice
// processing, as LiveKit asks for it by default. "on" turns the
// browser's noise removers off, because two must never run on one
// voice, and keeps what the model does not do: echo cancellation and
// automatic gain.
export type NoiseRemoval = "off" | "on";

export type MicCapture = {
  echoCancellation: boolean;
  noiseSuppression: boolean;
  autoGainControl: boolean;
  // Not in every browser; one without it ignores the setting.
  voiceIsolation: boolean;
};

// A new object each call, so no caller can change another's settings.
export function outgoingMicCapture(noiseRemoval: NoiseRemoval): MicCapture {
  switch (noiseRemoval) {
    case "off":
      return {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        voiceIsolation: true,
      };
    case "on":
      return {
        echoCancellation: true,
        noiseSuppression: false,
        autoGainControl: true,
        voiceIsolation: false,
      };
  }
}

// Captures of the outgoing microphone besides the call's own (the level
// test), by their stops. The call reclaims the microphone before it
// reopens it with other settings: a capture still holding the old kind
// of processing would hand it to the call's new one.
const borrowed = new Set<() => void>();

// Registers a capture's stop; returns the function that forgets it.
export function borrowOutgoingMic(stop: () => void): () => void {
  borrowed.add(stop);
  return () => {
    borrowed.delete(stop);
  };
}

// Stops every borrowed capture.
export function reclaimOutgoingMic() {
  for (const stop of [...borrowed]) stop();
}
