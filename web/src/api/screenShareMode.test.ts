import { describe, expect, it } from "vitest";
import {
  parseScreenShareMode,
  SCREEN_SHARE_CEILING,
  SCREEN_SHARE_MODES,
  screenShareConstraints,
} from "./screenShareMode";

describe("screen share modes", () => {
  it("Detail is the behaviour sharing always had", () => {
    const detail = SCREEN_SHARE_MODES.detail;
    expect(detail.capture).toEqual({
      contentHint: "detail",
      resolution: { width: 2560, height: 1440, frameRate: 15 },
    });
    expect(detail.publish).toEqual({
      screenShareEncoding: { maxBitrate: 5_000_000, maxFramerate: 15 },
      degradationPreference: "maintain-resolution",
    });
  });

  it("Motion trades resolution for frames", () => {
    const motion = SCREEN_SHARE_MODES.motion;
    expect(motion.capture).toEqual({
      contentHint: "motion",
      resolution: { width: 1920, height: 1080, frameRate: 30 },
    });
    expect(motion.publish.degradationPreference).toBe("maintain-framerate");
    expect(motion.publish.screenShareEncoding.maxFramerate).toBe(30);
    const bitrate = motion.publish.screenShareEncoding.maxBitrate ?? 0;
    expect(bitrate).toBeGreaterThanOrEqual(5_000_000);
    expect(bitrate).toBeLessThanOrEqual(8_000_000);
  });

  it("the encoder's frame rate matches what is captured", () => {
    for (const mode of Object.values(SCREEN_SHARE_MODES)) {
      expect(mode.publish.screenShareEncoding.maxFramerate).toBe(
        mode.capture.resolution.frameRate,
      );
    }
  });

  it("reads anything unknown as Detail", () => {
    expect(parseScreenShareMode(undefined)).toBe("detail");
    expect(parseScreenShareMode("60fps")).toBe("detail");
    expect(parseScreenShareMode("detail")).toBe("detail");
    expect(parseScreenShareMode("motion")).toBe("motion");
  });
});

describe("a share whose mode the picker chooses", () => {
  // The capture starts before the mode is known, so it has to hold
  // enough for either: nothing is raised after.
  it("is captured at a ceiling that covers both modes", () => {
    for (const mode of Object.values(SCREEN_SHARE_MODES)) {
      const { width, height, frameRate } = mode.capture.resolution;
      expect(SCREEN_SHARE_CEILING.width).toBeGreaterThanOrEqual(width);
      expect(SCREEN_SHARE_CEILING.height).toBeGreaterThanOrEqual(height);
      expect(SCREEN_SHARE_CEILING.frameRate ?? 0).toBeGreaterThanOrEqual(
        frameRate ?? 0,
      );
    }
  });

  // What a browser's Detail share asks getDisplayMedia for, so the
  // desktop app's Detail ends up the same.
  it("is brought down to Detail as a browser captures it", () => {
    expect(screenShareConstraints("detail")).toEqual({
      width: { ideal: 2560 },
      height: { ideal: 1440 },
      frameRate: 15,
    });
  });

  it("is brought down to Motion's 1080p at 30 fps", () => {
    expect(screenShareConstraints("motion")).toEqual({
      width: { ideal: 1920 },
      height: { ideal: 1080 },
      frameRate: 30,
    });
  });
});
