import { beforeEach, describe, expect, it, vi } from "vitest";

const storage = vi.hoisted(() => {
  const map = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
  });
  return map;
});

import {
  DEFAULT_SCREEN_SHARE_MODE,
  parseScreenShareMode,
  SCREEN_SHARE_MODES,
  SCREEN_SHARE_STORAGE_KEY,
  useScreenShareModeStore,
} from "./screenShareMode";

beforeEach(() => {
  storage.clear();
  useScreenShareModeStore.setState({ mode: DEFAULT_SCREEN_SHARE_MODE });
});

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
        mode.capture.resolution?.frameRate,
      );
    }
  });
});

describe("the remembered mode", () => {
  it("reads anything unknown as Detail", () => {
    expect(parseScreenShareMode(null)).toBe("detail");
    expect(parseScreenShareMode("60fps")).toBe("detail");
    expect(parseScreenShareMode("motion")).toBe("motion");
  });

  it("keeps the choice in localStorage", () => {
    useScreenShareModeStore.getState().setMode("motion");
    expect(useScreenShareModeStore.getState().mode).toBe("motion");
    expect(storage.get(SCREEN_SHARE_STORAGE_KEY)).toBe("motion");
  });
});
