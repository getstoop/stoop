import { MAX_ATTACHMENTS } from "@stoop/core/attachments";
import { clipFormFields } from "@stoop/core/clips";
import { describe, expect, it } from "vitest";
import { asCameraClip, cameraBlocked, captureOff, pendingName } from "./cameraClip";
import { FULL } from "./recording";

const video = { uri: "file:///picker/video.mov", name: "video.mov", type: "video/quicktime", kind: "video" as const };

describe("a video from the Camera button", () => {
  it("is marked a camera clip with the camera's length, and is otherwise as picked", () => {
    const clip = asCameraClip({ ...video, size: 4_000_000, duration: 18_240.6 });
    expect(clip).toEqual({
      ...video,
      size: 4_000_000,
      duration: 18_240.6,
      clip: { kind: "camera", durationMs: 18_241 },
    });
  });

  it("uploads as a camera clip with its length and no bars", () => {
    const { clip } = asCameraClip({ ...video, duration: 18_000 });
    expect(clip && clipFormFields(clip)).toEqual({ clip: "camera", duration_ms: "18000" });
  });

  it("sends no length when the camera gave none", () => {
    for (const duration of [undefined, 0, -1]) {
      const { clip } = asCameraClip({ ...video, duration });
      expect(clip && clipFormFields(clip)).toEqual({ clip: "camera" });
    }
  });

  it("leaves anything that is not a video unmarked", () => {
    const photo = { uri: "file:///picker/photo.jpg", name: "photo.jpg", type: "image/jpeg", kind: "image" as const };
    expect(asCameraClip(photo)).toBe(photo);
  });
});

describe("the Camera button", () => {
  it("has no room once ten files are held", () => {
    expect(cameraBlocked(false, 0)).toBeNull();
    expect(cameraBlocked(false, MAX_ATTACHMENTS - 1)).toBeNull();
    expect(cameraBlocked(false, MAX_ATTACHMENTS)).toBe(FULL);
  });

  it("takes nothing in a call, or until one left has closed, as the microphone", () => {
    expect(cameraBlocked(true, 0)).toBe("Leave the call to record");
    // The call's reason comes first: leaving it is what to do.
    expect(cameraBlocked(true, MAX_ATTACHMENTS)).toBe("Leave the call to record");
  });

  it("takes nothing while another composer records", () => {
    expect(cameraBlocked(false, 0, true)).toBe("Already recording");
  });
});

describe("the microphone and the camera buttons", () => {
  const free = { editing: false, sending: false, recorderIdle: true, filming: false };

  it("are on when nothing is going", () => {
    expect(captureOff(free)).toBe(false);
  });

  it("are both off from the press of either, so the two never run together", () => {
    // The recorder starting, recording or stopping.
    expect(captureOff({ ...free, recorderIdle: false })).toBe(true);
    // The camera on its way up, or up.
    expect(captureOff({ ...free, filming: true })).toBe(true);
  });

  it("are off during an edit and while a send is out", () => {
    expect(captureOff({ ...free, editing: true })).toBe(true);
    expect(captureOff({ ...free, sending: true })).toBe(true);
  });
});

describe("a held file's name for a screen reader", () => {
  it("is a camera clip's kind and length, and any other file's name", () => {
    expect(pendingName(asCameraClip({ ...video, duration: 18_000 }))).toBe("Camera clip, 0:18");
    expect(pendingName(asCameraClip(video))).toBe("Camera clip");
    expect(pendingName(video)).toBe("video.mov");
    expect(pendingName({ name: "Voice clip 2026-11-28 14.05.m4a", clip: { kind: "voice", durationMs: 1000 } })).toBe(
      "Voice clip 2026-11-28 14.05.m4a",
    );
  });
});
