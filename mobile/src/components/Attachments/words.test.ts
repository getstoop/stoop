import { create } from "@bufbuild/protobuf";
import { AttachmentSchema, ClipKind } from "@stoop/gen/stoop/chat/v1/message_pb";
import { describe, expect, it } from "vitest";
import {
  audioLabel,
  cardLabel,
  positionLabel,
  positionWords,
  tileLabel,
  unplayedClipLabel,
  videoLabel,
  voiceClipTime,
} from "./words";

const file = (name: string, contentType: string, clip = ClipKind.UNSPECIFIED, durationMs = 0) =>
  create(AttachmentSchema, { fileId: name, name, contentType, size: 2048n, clip, durationMs });

const video = file("IMG_2042.mov", "video/quicktime");
const camera = file("Camera clip 2026-11-28 14.05.mp4", "video/mp4", ClipKind.CAMERA, 18_000);
const screen = file("Screen recording 2026-11-28 14.05.mp4", "video/mp4", ClipKind.SCREEN, 151_000);
const voice = file("Voice clip 2026-11-28 14.05.m4a", "audio/mp4", ClipKind.VOICE, 64_000);
const song = file("song.mp3", "audio/mpeg");

describe("a file's words for a screen reader", () => {
  it("names an ordinary file by its name", () => {
    expect(videoLabel(video)).toBe("Video, IMG_2042.mov, 2.0 KB");
    expect(tileLabel(video, 2, 4, true)).toBe("Video 3 of 4, IMG_2042.mov");
    expect(cardLabel(song)).toBe("song.mp3, 2.0 KB");
  });

  it("names a clip by its kind and length, never its file name", () => {
    expect(videoLabel(camera)).toBe("Camera clip, 0:18, 2.0 KB");
    expect(videoLabel(screen)).toBe("Screen recording, 2:31, 2.0 KB");
    expect(tileLabel(screen, 0, 2, true)).toBe("Video 1 of 2, Screen recording, 2:31");
    expect(cardLabel(voice)).toBe("Voice clip, 1:04, 2.0 KB");
  });

  it("names a clip of unknown length by its kind alone", () => {
    expect(cardLabel(file("clip.mp4", "video/mp4", ClipKind.CAMERA))).toBe("Camera clip, 2.0 KB");
  });

  it("says a clip the phone can't play is one", () => {
    expect(unplayedClipLabel(voice)).toBe("Voice clip, 1:04, 2.0 KB. This phone can't play it.");
  });
});

describe("an audio player's words", () => {
  it("names Play and Pause for the file, and for a voice clip as one", () => {
    expect(audioLabel(song, false)).toBe("Play song.mp3");
    expect(audioLabel(song, true)).toBe("Pause song.mp3");
    expect(audioLabel(voice, false)).toBe("Play voice clip");
    expect(audioLabel(voice, true)).toBe("Pause voice clip");
  });

  it("names the track the same way", () => {
    expect(positionLabel(song)).toBe("Position in song.mp3");
    expect(positionLabel(voice)).toBe("Position in voice clip");
  });

  it("says where a file is as times, and a voice clip in seconds", () => {
    expect(positionWords(false, 27.9, 71.98)).toBe("0:27 of 1:12");
    expect(positionWords(true, 15.2, 42)).toBe("15 seconds of 42");
  });

  it("shows a voice clip's time against its length, at rest too", () => {
    expect(voiceClipTime(0, 42)).toBe("0:00 / 0:42");
    expect(voiceClipTime(15.9, 42)).toBe("0:15 / 0:42");
    // Never past the length, nor a length when there is none yet.
    expect(voiceClipTime(43, 42)).toBe("0:42 / 0:42");
    expect(voiceClipTime(3.2, 0)).toBe("0:03");
  });
});
