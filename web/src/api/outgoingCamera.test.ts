// What the call's camera is asked for, shared by the call and the
// preview of its camera.

import { VideoPresets } from "livekit-client";
import { describe, expect, it } from "vitest";
import { CALL_CAMERA, callCameraCapture } from "./outgoingCamera";

describe("CALL_CAMERA", () => {
  it("is LiveKit's 1080p preset, which the call used before it was stated", () => {
    expect({ ...CALL_CAMERA }).toEqual({ ...VideoPresets.h1080.resolution });
  });

  it("is 16:9", () => {
    expect(CALL_CAMERA.aspectRatio).toBeCloseTo(16 / 9);
    expect(CALL_CAMERA.width / CALL_CAMERA.height).toBe(
      CALL_CAMERA.aspectRatio,
    );
  });
});

describe("callCameraCapture", () => {
  it("asks for the size, the rate and the shape as preferences", () => {
    expect(callCameraCapture()).toEqual({
      width: 1920,
      height: 1080,
      frameRate: 30,
      aspectRatio: 1920 / 1080,
    });
  });

  it("hands out a new object each time", () => {
    const first = callCameraCapture();
    first.width = 1;
    expect(callCameraCapture().width).toBe(1920);
  });
});
