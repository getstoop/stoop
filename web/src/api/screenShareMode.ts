import type {
  ScreenShareCaptureOptions,
  TrackPublishOptions,
  VideoResolution,
} from "livekit-client";

// How a screen share is tuned. Text wants resolution and can live with
// few frames; gameplay wants frames and can live with a softer picture.
// Each mode is a set of ceilings (a smaller screen is never scaled up)
// plus what the encoder gives up when bandwidth runs short. The desktop
// app's screen picker chooses one; a browser always shares in Detail.
// Viewers need nothing. docs/architecture/voice.md → Screen share modes.

export type ScreenShareMode = "detail" | "motion";

interface ModeDefinition {
  capture: Required<Pick<ScreenShareCaptureOptions, "contentHint">> & {
    resolution: VideoResolution;
  };
  publish: Required<
    Pick<TrackPublishOptions, "screenShareEncoding" | "degradationPreference">
  >;
}

// Detail keeps 1440p sharp for a large display where 1080p shrank it, and
// drops frames before resolution. Motion keeps frames and drops
// resolution. 6 Mbps sits in the 5-8 Mbps the ticket allows.
export const SCREEN_SHARE_MODES: Record<ScreenShareMode, ModeDefinition> = {
  detail: {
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

// Anything that is not a known mode reads as Detail.
export function parseScreenShareMode(raw: unknown): ScreenShareMode {
  return raw === "motion" ? "motion" : "detail";
}

// What a share is captured at when the picker chooses the mode: the mode
// is known only once the capture has started, so the capture asks for
// enough for either and is brought down to the mode after.
export const SCREEN_SHARE_CEILING: VideoResolution = {
  width: 2560,
  height: 1440,
  frameRate: 30,
};

// What a capture made at the ceiling is brought down to: the constraints
// LiveKit asks getDisplayMedia for when handed the mode's resolution
// (screenCaptureToDisplayMediaStreamOptions, outside Safari).
export function screenShareConstraints(
  mode: ScreenShareMode,
): MediaTrackConstraints {
  const { width, height, frameRate } =
    SCREEN_SHARE_MODES[mode].capture.resolution;
  return { width: { ideal: width }, height: { ideal: height }, frameRate };
}
