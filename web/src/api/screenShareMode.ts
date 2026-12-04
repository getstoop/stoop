import type {
  ScreenShareCaptureOptions,
  TrackPublishOptions,
} from "livekit-client";
import { create } from "zustand";

// How a screen share is tuned. Text wants resolution and can live with
// few frames; gameplay wants frames and can live with a softer picture.
// Each mode is a set of ceilings (a smaller screen is never scaled up)
// plus what the encoder gives up when bandwidth runs short. The choice
// is made on the sharing device and kept in localStorage like the other
// per-device voice settings, never on the server; viewers need nothing.
// It applies to the next share, not a running one. docs/architecture/
// voice.md → Video and screen share.

export type ScreenShareMode = "detail" | "motion";

export const SCREEN_SHARE_STORAGE_KEY = "stoop.screenShareMode";
export const DEFAULT_SCREEN_SHARE_MODE: ScreenShareMode = "detail";

interface ModeDefinition {
  label: string;
  hint: string;
  capture: Pick<ScreenShareCaptureOptions, "contentHint" | "resolution">;
  publish: Required<
    Pick<TrackPublishOptions, "screenShareEncoding" | "degradationPreference">
  >;
}

// Detail keeps 1440p sharp for a large display where 1080p shrank it, and
// drops frames before resolution. Motion keeps frames and drops
// resolution. 6 Mbps sits in the 5-8 Mbps the ticket allows.
export const SCREEN_SHARE_MODES: Record<ScreenShareMode, ModeDefinition> = {
  detail: {
    label: "Detail",
    hint: "docs, text",
    capture: {
      contentHint: "detail",
      resolution: { width: 2560, height: 1440, frameRate: 15 },
    },
    publish: {
      screenShareEncoding: { maxBitrate: 5_000_000, maxFramerate: 15 },
      degradationPreference: "maintain-resolution",
    },
  },
  motion: {
    label: "Motion",
    hint: "games, video",
    capture: {
      contentHint: "motion",
      resolution: { width: 1920, height: 1080, frameRate: 30 },
    },
    publish: {
      screenShareEncoding: { maxBitrate: 6_000_000, maxFramerate: 30 },
      degradationPreference: "maintain-framerate",
    },
  },
};

export const SCREEN_SHARE_MODE_ORDER: ScreenShareMode[] = ["detail", "motion"];

// Anything that is not a known mode reads as the default.
export function parseScreenShareMode(raw: unknown): ScreenShareMode {
  return raw === "motion" || raw === "detail" ? raw : DEFAULT_SCREEN_SHARE_MODE;
}

interface ScreenShareModeState {
  mode: ScreenShareMode;
  setMode: (mode: ScreenShareMode) => void;
}

function loadMode(): ScreenShareMode {
  try {
    return parseScreenShareMode(localStorage.getItem(SCREEN_SHARE_STORAGE_KEY));
  } catch {
    return DEFAULT_SCREEN_SHARE_MODE;
  }
}

export const useScreenShareModeStore = create<ScreenShareModeState>((set) => ({
  mode: loadMode(),
  setMode: (mode) => {
    try {
      localStorage.setItem(SCREEN_SHARE_STORAGE_KEY, mode);
    } catch {
      // Private mode or storage disabled: the choice lasts for this page.
    }
    set({ mode });
  },
}));
