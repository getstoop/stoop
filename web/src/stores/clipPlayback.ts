import { create } from "zustand";
import { CLIP_SPEEDS, nextSpeed } from "../core/clipPlayer";

// Voice clip playback, for the whole app: the speed every player runs
// at, and which player is the one playing (components/ClipPlayer/).

// The speed picked on any player, used again next time.
export const CLIP_SPEED_STORAGE_KEY = "stoop.clipSpeed";

export function savedSpeed(): number {
  try {
    const saved = Number(localStorage.getItem(CLIP_SPEED_STORAGE_KEY));
    return CLIP_SPEEDS.includes(saved) ? saved : 1;
  } catch {
    return 1;
  }
}

interface ClipPlaybackState {
  speed: number;
}

export const useClipPlaybackStore = create<ClipPlaybackState>(() => ({
  speed: savedSpeed(),
}));

// Moves every player to the next speed.
export function cycleClipSpeed() {
  const speed = nextSpeed(useClipPlaybackStore.getState().speed);
  useClipPlaybackStore.setState({ speed });
  try {
    localStorage.setItem(CLIP_SPEED_STORAGE_KEY, String(speed));
  } catch {
    // Not remembered past this page, then.
  }
}

// Anything that can be told to stop: an audio element.
type Player = { pause: () => void };

let playing: Player | null = null;

// One clip plays at a time: a player that starts pauses the one before.
export function claimPlayback(player: Player) {
  if (playing && playing !== player) playing.pause();
  playing = player;
}

// Stops whatever clip is playing: a recording is about to start, and
// would record it.
export function pausePlayback() {
  playing?.pause();
  playing = null;
}

// A player that paused, ended or went away is no longer the one.
export function releasePlayback(player: Player) {
  if (playing === player) playing = null;
}
