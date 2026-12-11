import { create } from "zustand";
import type { CheckStage } from "../api/deviceCheckRules";

// The camera and microphone check as its dialog draws it
// (components/DeviceCheck). api/deviceCheck.ts runs the check and is the
// only writer; the recorded test itself is held there, not here.
export interface DeviceCheckState {
  open: boolean;
  stage: CheckStage;
  // How long the test has been recording.
  elapsedMs: number;
  // The level of what the test is sending, 0 to 1, while it records.
  level: number | null;
  // The recorded test: its length, where its playback is, and whether
  // it is playing.
  durationMs: number;
  positionMs: number;
  playing: boolean;
  // Why the microphone could not be opened for a test.
  error: string | null;
}

// A check with nothing recorded.
export const NO_TEST: Omit<DeviceCheckState, "open"> = {
  stage: "ready",
  elapsedMs: 0,
  level: null,
  durationMs: 0,
  positionMs: 0,
  playing: false,
  error: null,
};

export const useDeviceCheckStore = create<DeviceCheckState>(() => ({
  open: false,
  ...NO_TEST,
}));
