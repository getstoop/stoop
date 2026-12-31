import { MAX_ATTACHMENTS } from "@stoop/core/attachments";
import { CLIP_LIMIT_MS, type ClipFields, WAVEFORM_BARS } from "@stoop/core/clips";
import { describe, expect, it } from "vitest";
import {
  atLimit,
  canRetry,
  COUNTDOWN_MS,
  FLOOR_DB,
  FULL,
  isRecording,
  keepable,
  MIN_CLIP_MS,
  fillLevels,
  LEVEL_BARS,
  levelFromDb,
  micBlocked,
  recentLevels,
  recordedClip,
  recordingClock,
  recordingUris,
  retryHint,
  SAMPLE_MS,
  splitPending,
  TOP_DB,
  voiceLimitMs,
} from "./recording";

const MB = 1024 * 1024;

describe("a recorder's level", () => {
  it("maps the range drawn to 0..1", () => {
    expect(levelFromDb(FLOOR_DB)).toBe(0);
    expect(levelFromDb(TOP_DB)).toBe(1);
    expect(levelFromDb((FLOOR_DB + TOP_DB) / 2)).toBeCloseTo(0.5);
  });

  it("holds what is under the floor at silence and what is over the top at full", () => {
    // The recorder's own silence, on both phones.
    expect(levelFromDb(-160)).toBe(0);
    expect(levelFromDb(-51)).toBe(0);
    expect(levelFromDb(0)).toBe(1);
    expect(levelFromDb(3)).toBe(1);
  });

  it("reads no level, or one that is no number, as silence", () => {
    expect(levelFromDb(undefined)).toBe(0);
    expect(levelFromDb(null)).toBe(0);
    expect(levelFromDb(Number.NaN)).toBe(0);
    expect(levelFromDb(Number.NEGATIVE_INFINITY)).toBe(0);
  });
});

describe("a recording's levels", () => {
  it("keeps one level per sample of time, a late reading standing for those it missed", () => {
    const levels: number[] = [];
    fillLevels(levels, 0.2, SAMPLE_MS);
    expect(levels).toEqual([0.2]);
    // Half a second later, with nothing read between.
    fillLevels(levels, 0.8, 6 * SAMPLE_MS);
    expect(levels).toEqual([0.2, 0.8, 0.8, 0.8, 0.8, 0.8]);
    // A reading that is not yet due adds nothing.
    fillLevels(levels, 0.5, 6 * SAMPLE_MS);
    expect(levels).toHaveLength(6);
  });

  it("draws the newest levels, the newest last, over silence until there are enough", () => {
    expect(recentLevels([])).toEqual(new Array(LEVEL_BARS).fill(0));
    const few = recentLevels([0.3, 0.6]);
    expect(few).toHaveLength(LEVEL_BARS);
    expect(few.slice(-2)).toEqual([0.3, 0.6]);
    expect(few[0]).toBe(0);
    const many = Array.from({ length: LEVEL_BARS + 5 }, (_, index) => index);
    expect(recentLevels(many)).toEqual(many.slice(5));
  });

  it("makes the clip's 64 bars from them", () => {
    const levels = Array.from({ length: 300 }, (_, index) => (index < 150 ? 0 : 1));
    const { clip } = recordedClip("file:///cache/a.m4a", 30_000, levels, new Date(2026, 10, 28, 14, 5));
    expect(clip.waveform).toHaveLength(WAVEFORM_BARS);
    expect(clip.waveform?.[0]).toBe(0);
    expect(clip.waveform?.[WAVEFORM_BARS - 1]).toBe(255);
  });

});

describe("a recording's time", () => {
  it("is limited to ten minutes, or to what fits the server's cap", () => {
    expect(voiceLimitMs(100 * MB)).toBe(CLIP_LIMIT_MS.voice);
    // 1 MB at 48 kbit/s, less the headroom: 157 whole seconds.
    expect(voiceLimitMs(MB)).toBe(157_000);
    expect(voiceLimitMs(1000)).toBeLessThan(1000);
  });

  it("says the time so far and the limit", () => {
    expect(recordingClock(0, 600_000)).toEqual({ elapsed: "0:00", limit: "10:00 max", closing: false });
    expect(recordingClock(7_900, 600_000)).toEqual({ elapsed: "0:07", limit: "10:00 max", closing: false });
    expect(recordingClock(65_000, 157_000).limit).toBe("2:37 max");
  });

  it("counts the last thirty seconds down", () => {
    const limit = 600_000;
    expect(recordingClock(limit - COUNTDOWN_MS - 1000, limit).closing).toBe(false);
    expect(recordingClock(limit - COUNTDOWN_MS, limit)).toEqual({ elapsed: "9:30", limit: "0:30 left", closing: true });
    expect(recordingClock(limit - 1000, limit).limit).toBe("0:01 left");
    expect(recordingClock(limit + 400, limit).limit).toBe("0:00 left");
  });

  it("counts down from the start under a limit of thirty seconds or less", () => {
    expect(recordingClock(0, 20_000)).toEqual({ elapsed: "0:00", limit: "0:20 left", closing: true });
  });

  it("stops at the limit", () => {
    expect(atLimit(599_900, 600_000)).toBe(false);
    expect(atLimit(600_000, 600_000)).toBe(true);
    expect(atLimit(600_100, 600_000)).toBe(true);
  });
});

describe("the microphone button", () => {
  it("records with room for the clip and no call", () => {
    expect(micBlocked(false, 0)).toBeNull();
    expect(micBlocked(false, MAX_ATTACHMENTS - 1)).toBeNull();
  });

  it("is the call's while in one", () => {
    expect(micBlocked(true, 0)).toBe("Leave the call to record");
    expect(micBlocked(true, MAX_ATTACHMENTS)).toBe("Leave the call to record");
  });

  it("is the call's until a call left has closed, which the caller counts as in one", () => {
    // callHasAudio (call/callBar) is true through the closing.
    expect(micBlocked(true, 0, true)).toBe("Leave the call to record");
  });

  it("waits while another composer records", () => {
    expect(micBlocked(false, 0, true)).toBe("Already recording");
    expect(micBlocked(false, MAX_ATTACHMENTS, true)).toBe("Already recording");
  });

  it("has no room once the message is full", () => {
    expect(micBlocked(false, MAX_ATTACHMENTS)).toBe(FULL);
    expect(FULL).toBe("At most 10 files per message");
  });
});

describe("a recorded clip", () => {
  it("is held as an audio file named for when it was made", () => {
    const clip = recordedClip("file:///cache/a.m4a", 4234.6, [0.5], new Date(2026, 10, 28, 14, 5));
    expect(clip).toMatchObject({
      uri: "file:///cache/a.m4a",
      name: "Voice clip 2026-11-28 14.05.m4a",
      type: "audio/mp4",
      kind: "audio",
    });
    expect(clip.clip.kind).toBe("voice");
    expect(clip.clip.durationMs).toBe(4235);
  });
});

describe("what is kept of a recording", () => {
  it("keeps one of half a second or more whose file holds something", () => {
    expect(keepable(MIN_CLIP_MS, 4000)).toBe("keep");
    expect(keepable(600_000, 1)).toBe("keep");
  });

  it("drops one under half a second, whatever its file", () => {
    expect(keepable(MIN_CLIP_MS - 1, 4000)).toBe("short");
    expect(keepable(0, undefined)).toBe("short");
  });

  it("drops one whose file is empty or missing", () => {
    expect(keepable(5000, 0)).toBe("unsaved");
    expect(keepable(5000, undefined)).toBe("unsaved");
  });
});

describe("the files a send takes", () => {
  const voice: ClipFields = { kind: "voice", durationMs: 1000 };
  const photo = { key: "photo", uri: "file:///photo.jpg", fileId: "1" };
  const failedPhoto = { key: "failed-photo", uri: "file:///other.jpg", error: "Network request failed" };
  const bigPhoto = { key: "big-photo", uri: "file:///huge.jpg", error: "Too big", refused: true };
  const clip = { key: "clip", uri: "file:///clip.m4a", fileId: "2", clip: voice };
  const failedClip = { key: "failed-clip", uri: "file:///again.m4a", error: "Network request failed", clip: voice };

  it("takes everything but a file whose upload failed, which stays to try again", () => {
    const { sent, kept } = splitPending([photo, failedPhoto, bigPhoto, clip, failedClip]);
    expect(sent.map((item) => item.key)).toEqual(["photo", "big-photo", "clip"]);
    expect(kept.map((item) => item.key)).toEqual(["failed-photo", "failed-clip"]);
  });

  it("lets a picked file whose upload failed be tried again, from the file it names", () => {
    expect(canRetry(failedPhoto)).toBe(true);
    expect(canRetry(photo)).toBe(false);
    // Never the app's to delete.
    expect(recordingUris([failedPhoto])).toEqual([]);
  });

  it("says what trying again does: carry on with an upload the server started, or send the file again", () => {
    expect(retryHint({ ...failedPhoto, uploadId: "up-1" })).toBe("Carries on with the upload");
    // A single request, or one in parts whose starting request was lost.
    expect(retryHint(failedPhoto)).toBe("Uploads the file again");
  });

  it("takes a file refused before any upload, which trying again can't mend", () => {
    const tooBig = { key: "big", uri: "file:///big.m4a", error: "Too big", refused: true, clip: voice };
    expect(canRetry(tooBig)).toBe(false);
    expect(canRetry(bigPhoto)).toBe(false);
    expect(canRetry(failedClip)).toBe(true);
    expect(canRetry(clip)).toBe(false);
    const { sent, kept } = splitPending([tooBig, bigPhoto, failedClip]);
    expect(sent.map((item) => item.key)).toEqual(["big", "big-photo"]);
    expect(kept.map((item) => item.key)).toEqual(["failed-clip"]);
  });

  it("takes nothing from an empty composer", () => {
    expect(splitPending([])).toEqual({ sent: [], kept: [] });
  });

  it("names the recordings among them, which are the app's to delete", () => {
    expect(recordingUris([photo, failedPhoto, clip, failedClip])).toEqual(["file:///clip.m4a", "file:///again.m4a"]);
    expect(recordingUris([photo])).toEqual([]);
  });

  // The system camera's file, marked a camera clip: held as a picked
  // file is.
  const camera: ClipFields = { kind: "camera", durationMs: 18_000 };
  const cameraClip = { key: "camera", uri: "file:///picker/video.mov", fileId: "3", clip: camera };
  const failedCamera = { key: "failed-camera", uri: "file:///picker/other.mov", error: "Network request failed", clip: camera };

  it("counts only a voice clip as a recording of the app's own", () => {
    expect(isRecording(clip)).toBe(true);
    expect(isRecording(cameraClip)).toBe(false);
    expect(isRecording(photo)).toBe(false);
  });

  it("keeps a camera clip whose upload failed, as a picked file's, to try again", () => {
    expect(canRetry(failedCamera)).toBe(true);
    const { sent, kept } = splitPending([cameraClip, failedCamera, failedClip]);
    expect(sent.map((item) => item.key)).toEqual(["camera"]);
    expect(kept.map((item) => item.key)).toEqual(["failed-camera", "failed-clip"]);
  });

  it("never names a camera clip's file for deleting", () => {
    expect(recordingUris([cameraClip, failedCamera, clip])).toEqual(["file:///clip.m4a"]);
  });
});
