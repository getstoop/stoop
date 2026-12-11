import { create } from "zustand";
import type { NoiseRemoval } from "./outgoingMic";

// "Remove background noise": whether Stoop cleans your microphone with
// its own model before your voice is sent, and how hard. A choice about
// this computer (the model costs processor time, and how much noise
// there is depends on the room it sits in), so it is kept in
// localStorage like the voice volume and never on the server. Off by
// default. The model itself is applied in api/voiceNoiseRemoval.ts,
// which also writes what the call is doing with it back here for the
// microphone menu. docs/architecture/voice.md → Noise removal.

export const NOISE_REMOVAL_STORAGE_KEY = "stoop.noiseRemoval";
export const NOISE_STRENGTH_STORAGE_KEY = "stoop.noiseRemovalStrength";

// The most the model may take off the noise, in dB: the slider's ends
// and where it starts. Past the top the voice itself suffers, so full
// strength is never offered.
export const MIN_STRENGTH = 6;
export const MAX_STRENGTH = 25;
export const DEFAULT_STRENGTH = 15;

// A whole number of dB within the slider's ends; anything that is not a
// number reads as the default.
export function clampStrength(raw: unknown): number {
  const value = typeof raw === "string" && raw !== "" ? Number(raw) : raw;
  if (typeof value !== "number" || !Number.isFinite(value))
    return DEFAULT_STRENGTH;
  return Math.min(MAX_STRENGTH, Math.max(MIN_STRENGTH, Math.round(value)));
}

// What the call is doing with the choice: nothing, fetching and starting
// the model (the browser's own noise removal stays until it is ready),
// or running it.
export type NoiseRemovalPhase = "off" | "loading" | "on";

interface NoiseRemovalState {
  // The choice, as stored.
  enabled: boolean;
  strength: number;
  phase: NoiseRemovalPhase;
  // How far along the download is, 0 to 1, while loading.
  progress: number;
  // The model was turned off because it could not run or keep up; the
  // menu says so until the switch is turned on again.
  fellBack: boolean;
  // What the call's microphone is captured with right now, and how many
  // times it has been reopened: the menu's level test asks for the same
  // and reopens after the call has (api/micTest.ts).
  capture: NoiseRemoval;
  reopened: number;
  setEnabled: (enabled: boolean) => void;
  setStrength: (strength: number) => void;
  setPhase: (phase: NoiseRemovalPhase) => void;
  setProgress: (progress: number) => void;
  setCapture: (capture: NoiseRemoval) => void;
  fallBack: () => void;
}

function loadEnabled(): boolean {
  try {
    return localStorage.getItem(NOISE_REMOVAL_STORAGE_KEY) === "on";
  } catch {
    return false;
  }
}

function loadStrength(): number {
  try {
    const raw = localStorage.getItem(NOISE_STRENGTH_STORAGE_KEY);
    return raw === null ? DEFAULT_STRENGTH : clampStrength(raw);
  } catch {
    return DEFAULT_STRENGTH;
  }
}

function save(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Private mode or storage disabled: the choice lasts for this page.
  }
}

export const useNoiseRemovalStore = create<NoiseRemovalState>((set) => ({
  enabled: loadEnabled(),
  strength: loadStrength(),
  phase: "off",
  progress: 0,
  fellBack: false,
  capture: "off",
  reopened: 0,
  setEnabled: (enabled) => {
    save(NOISE_REMOVAL_STORAGE_KEY, enabled ? "on" : "off");
    // Turning it on again is the retry after a fallback.
    set(enabled ? { enabled, fellBack: false } : { enabled });
  },
  setStrength: (raw) => {
    const strength = clampStrength(raw);
    save(NOISE_STRENGTH_STORAGE_KEY, String(strength));
    set({ strength });
  },
  setPhase: (phase) => set({ phase, progress: 0 }),
  setProgress: (progress) => set({ progress }),
  setCapture: (capture) =>
    set((state) => ({ capture, reopened: state.reopened + 1 })),
  fallBack: () => {
    save(NOISE_REMOVAL_STORAGE_KEY, "off");
    set({ enabled: false, fellBack: true, phase: "off", progress: 0 });
  },
}));
