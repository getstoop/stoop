import { reduceWaveform, wavBytes } from "../../core/clips";

// A clip for the stories: a tone written here, so play works with no
// microphone and no server, and bars to match it.

export const STORY_CLIP_SECONDS = 3;
const RATE = 16_000;

export function storyClipSound(): Blob {
  const samples = Int16Array.from(
    { length: STORY_CLIP_SECONDS * RATE },
    (_, index) => {
      // A beep each half second.
      const loud = (index / RATE) % 0.5 < 0.2 ? 0.4 : 0;
      return Math.round(
        loud * 32767 * Math.sin((2 * Math.PI * 440 * index) / RATE),
      );
    },
  );
  return new Blob([wavBytes(samples, RATE).buffer as ArrayBuffer], {
    type: "audio/wav",
  });
}

export const storyClipWaveform = reduceWaveform(
  Array.from({ length: 300 }, (_, index) =>
    (index / 100) % 0.5 < 0.2 ? 0.5 + 0.4 * Math.sin(index) ** 2 : 0.04,
  ),
);
