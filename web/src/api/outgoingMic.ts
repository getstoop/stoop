// What the browser is asked for when it opens the microphone you speak
// into: the call's track (voice.ts, both the join's own capture and any
// LiveKit opens later) and the microphone menu's level test while muted
// (micTest.ts). One definition, because the two must ask alike: the test
// has to sound like the call, and Chrome runs one processed capture per
// microphone, so a second capture asking for different processing
// silently gets the first one's. Clips and recordings keep their own
// (recorder.ts).

// Whether Stoop removes background noise from your voice. Only "off"
// exists so far: the browser's own voice processing, as LiveKit asks for
// it by default.
export type NoiseRemoval = "off";

export type MicCapture = {
  echoCancellation: boolean;
  noiseSuppression: boolean;
  autoGainControl: boolean;
  // Not in every browser; one without it ignores the setting.
  voiceIsolation: boolean;
};

// A new object each call: LiveKit writes into the settings it is given
// (the device it opened, the one switched to).
export function outgoingMicCapture(noiseRemoval: NoiseRemoval): MicCapture {
  switch (noiseRemoval) {
    case "off":
      return {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        voiceIsolation: true,
      };
  }
}
