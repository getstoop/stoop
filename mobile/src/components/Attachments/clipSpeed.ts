import { nextSpeed } from "@stoop/core/clipPlayer";

// The speed voice clips play at, for the whole app: picked on any
// clip's player and kept for as long as the app runs, as web keeps its
// own for the tab (core/clipPlayer has the speeds). Ordinary audio
// files never play at it (audio.ts).

let speed = 1;
const listeners = new Set<() => void>();

export const clipSpeed = () => speed;

export function subscribeClipSpeed(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// Moves every player to the next speed, and says which.
export function cycleClipSpeed(): number {
  speed = nextSpeed(speed);
  for (const listener of listeners) listener();
  return speed;
}

// The rate a file plays at: the speed for a voice clip, 1 for any other.
export const rateFor = (voiceClip: boolean) => (voiceClip ? speed : 1);
