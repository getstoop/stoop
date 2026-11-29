import { describe, expect, it } from "vitest";
import { ClipKind } from "../gen/stoop/chat/v1/message_pb";
import {
  base64,
  CLIP_LIMIT_MS,
  clipExtension,
  clipFileName,
  clipFormat,
  clipFormFields,
  clipKindName,
  clipLabel,
  clipLength,
  clipLengthWords,
  clipLimitMs,
  clipName,
  clipPlace,
  clipProgress,
  clipSizeWords,
  clock,
  reduceWaveform,
  sentenceStart,
  WAVEFORM_BARS,
  wavBytes,
} from "./clips";

describe("clipFormat", () => {
  it("prefers AAC in MP4 for a voice clip", () => {
    expect(
      clipFormat("voice", [
        "audio/webm",
        "audio/mp4",
        "audio/mp4;codecs=mp4a.40.2",
      ]),
    ).toEqual({ mimeType: "audio/mp4;codecs=mp4a.40.2" });
  });

  it("falls back to WAV for a voice clip without an AAC encoder", () => {
    // MP4 with whatever the browser would put in it does not count.
    expect(clipFormat("voice", ["audio/webm", "audio/mp4"])).toBe("wav");
    expect(clipFormat("voice", ["audio/webm", "audio/ogg"])).toBe("wav");
    expect(clipFormat("voice", [])).toBe("wav");
  });

  it("records video as H.264 in MP4, or not at all", () => {
    expect(
      clipFormat("camera", [
        "video/mp4",
        "video/mp4;codecs=avc1.42E01F,mp4a.40.2",
      ]),
    ).toEqual({ mimeType: "video/mp4;codecs=avc1.42E01F,mp4a.40.2" });
    expect(
      clipFormat("screen", ["video/mp4;codecs=avc1.640028,mp4a.40.2"]),
    ).toEqual({ mimeType: "video/mp4;codecs=avc1.640028,mp4a.40.2" });
    expect(clipFormat("screen", ["video/mp4"])).toBeNull();
    expect(clipFormat("camera", ["video/webm"])).toBeNull();
    expect(clipFormat("screen", [])).toBeNull();
  });

  it("asks each picture for the level that holds it", () => {
    // A camera's 720p type does not make a screen recordable, nor the
    // other way round.
    expect(
      clipFormat("screen", ["video/mp4;codecs=avc1.42E01F,mp4a.40.2"]),
    ).toBeNull();
    expect(
      clipFormat("camera", ["video/mp4;codecs=avc1.640028,mp4a.40.2"]),
    ).toBeNull();
  });
});

describe("clipLengthWords", () => {
  it("says minutes and seconds, each singular when one", () => {
    expect(clipLengthWords(151_000)).toBe("2 minutes 31 seconds");
    expect(clipLengthWords(61_000)).toBe("1 minute 1 second");
    expect(clipLengthWords(60_000)).toBe("1 minute");
    expect(clipLengthWords(300_000)).toBe("5 minutes");
    expect(clipLengthWords(45_000)).toBe("45 seconds");
  });

  it("rounds to the nearest second and is never nothing", () => {
    expect(clipLengthWords(59_600)).toBe("1 minute");
    expect(clipLengthWords(1_499)).toBe("1 second");
    expect(clipLengthWords(200)).toBe("1 second");
    expect(clipLengthWords(0)).toBe("1 second");
  });
});

describe("clipSizeWords", () => {
  const MB = 1024 * 1024;

  it("says whole megabytes, and kilobytes under one", () => {
    expect(clipSizeWords(27.4 * MB)).toBe("27 MB");
    expect(clipSizeWords(MB)).toBe("1 MB");
    expect(clipSizeWords(640 * 1024)).toBe("640 KB");
    expect(clipSizeWords(10)).toBe("1 KB");
  });
});

describe("clipPlace", () => {
  it("names a channel as given, a conversation by who is in it", () => {
    expect(clipPlace({ name: "#general" })).toBe("#general");
    expect(clipPlace({ name: "Bea", conversation: true })).toBe(
      "your conversation with Bea",
    );
    expect(
      clipPlace({ name: "Ada (you)", conversation: true, notes: true }),
    ).toBe("your notes");
  });

  it("names a thread as one in its conversation", () => {
    expect(clipPlace({ name: "#general", thread: true })).toBe(
      "a thread in #general",
    );
    expect(clipPlace({ name: "Bea", conversation: true, thread: true })).toBe(
      "a thread in your conversation with Bea",
    );
  });

  it("is nothing for a place with no name yet", () => {
    expect(clipPlace({ name: "" })).toBe("");
    expect(clipPlace({ name: " ", conversation: true })).toBe("");
    expect(clipPlace({ name: "", thread: true })).toBe("");
    expect(clipPlace({ name: "", conversation: true, notes: true })).toBe(
      "your notes",
    );
  });
});

describe("sentenceStart", () => {
  it("capitalises a place that starts a sentence", () => {
    expect(sentenceStart("your notes")).toBe("Your notes");
    expect(sentenceStart("a thread in #general")).toBe("A thread in #general");
    expect(sentenceStart("#general")).toBe("#general");
    expect(sentenceStart("")).toBe("");
  });
});

describe("clipLimitMs", () => {
  const MB = 1024 * 1024;

  it("is the kind's own limit under a roomy cap", () => {
    expect(clipLimitMs("voice", 100 * MB)).toBe(10 * 60_000);
    expect(clipLimitMs("camera", 100 * MB)).toBe(3 * 60_000);
    expect(clipLimitMs("screen", 100 * MB)).toBe(5 * 60_000);
    expect(clipLimitMs("voice", 100 * MB, true)).toBe(10 * 60_000);
  });

  it("shortens to what fits the cap at the bitrate", () => {
    // 1 MB less a tenth, at 6,000 bytes a second.
    expect(clipLimitMs("voice", MB)).toBe(157_000);
    // 10 MB less a tenth, at 318,500 bytes a second: the picture's
    // 2.5 Mbit/s and the sound's 48 kbit/s.
    expect(clipLimitMs("camera", 10 * MB)).toBe(29_000);
    // The same at 193,500 bytes a second.
    expect(clipLimitMs("screen", 10 * MB)).toBe(48_000);
    // WAV is exact: 32,000 bytes a second after the header.
    expect(clipLimitMs("voice", MB, true)).toBe(32_000);
  });

  it("never exceeds the kind's limit, and never goes below nothing", () => {
    expect(clipLimitMs("voice", Number.MAX_SAFE_INTEGER)).toBe(
      CLIP_LIMIT_MS.voice,
    );
    expect(clipLimitMs("voice", 0)).toBe(0);
    expect(clipLimitMs("voice", 10, true)).toBe(0);
  });
});

describe("clipProgress", () => {
  it("counts whole seconds up, and what is left down", () => {
    expect(clipProgress(0, 180_000)).toEqual({
      elapsed: 0,
      left: 180,
      closing: false,
    });
    expect(clipProgress(23_900, 180_000)).toEqual({
      elapsed: 23,
      left: 157,
      closing: false,
    });
  });

  it("is closing for the last thirty seconds", () => {
    expect(clipProgress(149_999, 180_000).closing).toBe(false);
    expect(clipProgress(150_000, 180_000)).toEqual({
      elapsed: 150,
      left: 30,
      closing: true,
    });
  });

  it("stops at nothing left when the stop comes late", () => {
    expect(clipProgress(181_200, 180_000)).toEqual({
      elapsed: 181,
      left: 0,
      closing: true,
    });
  });

  it("is closing from the start under a limit of thirty seconds", () => {
    expect(clipProgress(0, 30_000).closing).toBe(true);
  });
});

describe("reduceWaveform", () => {
  it("is always 64 bytes", () => {
    for (const count of [0, 1, 7, 64, 65, 1000, 12_000]) {
      expect(reduceWaveform(new Array(count).fill(0.5))).toHaveLength(
        WAVEFORM_BARS,
      );
    }
  });

  it("is silence for no samples", () => {
    expect([...reduceWaveform([])]).toEqual(new Array(64).fill(0));
  });

  it("maps one sample per bar straight across", () => {
    const levels = Array.from({ length: 64 }, (_, index) => index / 63);
    const bars = reduceWaveform(levels);
    expect(bars[0]).toBe(0);
    expect(bars[63]).toBe(255);
    expect(bars[32]).toBe(Math.round((32 / 63) * 255));
  });

  it("takes the loudest sample of each bar's share", () => {
    const levels = new Array(640).fill(0.1);
    levels[15] = 0.8; // in the second bar's ten
    const bars = reduceWaveform(levels);
    expect(bars[0]).toBe(26);
    expect(bars[1]).toBe(204);
    expect(bars[2]).toBe(26);
  });

  it("stretches fewer samples than bars", () => {
    const bars = reduceWaveform([0, 1]);
    expect(bars[0]).toBe(0);
    expect(bars[31]).toBe(0);
    expect(bars[32]).toBe(255);
    expect(bars[63]).toBe(255);
  });

  it("clamps what is out of range", () => {
    const bars = reduceWaveform([-1, 2, Number.NaN]);
    expect(bars[0]).toBe(0);
    expect(bars[30]).toBe(255);
    expect(bars[63]).toBe(0);
  });
});

describe("base64", () => {
  it("matches the standard encoding, padded", () => {
    const bytes = (text: string) => new TextEncoder().encode(text);
    expect(base64(bytes(""))).toBe("");
    expect(base64(bytes("f"))).toBe("Zg==");
    expect(base64(bytes("fo"))).toBe("Zm8=");
    expect(base64(bytes("foo"))).toBe("Zm9v");
    expect(base64(bytes("foobar"))).toBe("Zm9vYmFy");
    expect(base64(new Uint8Array([255, 254, 253]))).toBe("//79");
  });

  it("round-trips a waveform", () => {
    const bars = reduceWaveform(
      Array.from({ length: 300 }, (_, index) => (index % 17) / 16),
    );
    const text = base64(bars);
    expect(text).toHaveLength(88);
    expect([...Buffer.from(text, "base64")]).toEqual([...bars]);
  });
});

describe("clipFormFields", () => {
  const bars = new Uint8Array(64).fill(255);

  it("sends the kind, a whole length and the bars for a voice clip", () => {
    expect(
      clipFormFields({ kind: "voice", durationMs: 42_000.4, waveform: bars }),
    ).toEqual({
      clip: "voice",
      duration_ms: "42000",
      waveform: `${"/".repeat(85)}w==`,
    });
  });

  it("sends bars only for a voice clip, and only all 64", () => {
    expect(
      clipFormFields({ kind: "camera", durationMs: 1000, waveform: bars }),
    ).toEqual({ clip: "camera", duration_ms: "1000" });
    expect(
      clipFormFields({
        kind: "voice",
        durationMs: 1000,
        waveform: new Uint8Array(63),
      }),
    ).toEqual({ clip: "voice", duration_ms: "1000" });
  });

  it("keeps the length inside what the server takes", () => {
    expect(clipFormFields({ kind: "screen", durationMs: 0.2 })).toEqual({
      clip: "screen",
    });
    expect(
      clipFormFields({ kind: "screen", durationMs: 4_000_000 }).duration_ms,
    ).toBe("3600000");
  });
});

describe("wavBytes", () => {
  it("writes a 44-byte header and the samples, little-endian", () => {
    const bytes = wavBytes(new Int16Array([0, 1, -1, 32767, -32768]), 16_000);
    const view = new DataView(bytes.buffer);
    const ascii = (offset: number) =>
      String.fromCharCode(...bytes.subarray(offset, offset + 4));
    expect(bytes).toHaveLength(44 + 10);
    expect(ascii(0)).toBe("RIFF");
    expect(view.getUint32(4, true)).toBe(36 + 10);
    expect(ascii(8)).toBe("WAVE");
    expect(ascii(12)).toBe("fmt ");
    expect(view.getUint32(16, true)).toBe(16);
    expect(view.getUint16(20, true)).toBe(1);
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(16_000);
    expect(view.getUint32(28, true)).toBe(32_000);
    expect(view.getUint16(32, true)).toBe(2);
    expect(view.getUint16(34, true)).toBe(16);
    expect(ascii(36)).toBe("data");
    expect(view.getUint32(40, true)).toBe(10);
    expect(view.getInt16(44, true)).toBe(0);
    expect(view.getInt16(46, true)).toBe(1);
    expect(view.getInt16(48, true)).toBe(-1);
    expect(view.getInt16(50, true)).toBe(32767);
    expect(view.getInt16(52, true)).toBe(-32768);
  });

  it("writes a header alone for no samples", () => {
    const bytes = wavBytes(new Int16Array(0), 44_100);
    expect(bytes).toHaveLength(44);
    expect(new DataView(bytes.buffer).getUint32(28, true)).toBe(88_200);
  });
});

describe("clipFileName", () => {
  it("names the kind and the device's own time", () => {
    const at = new Date(2026, 10, 28, 14, 5);
    expect(clipFileName("voice", at, "m4a")).toBe(
      "Voice clip 2026-11-28 14.05.m4a",
    );
    expect(clipFileName("voice", at, "wav")).toBe(
      "Voice clip 2026-11-28 14.05.wav",
    );
    expect(clipFileName("camera", at, "mp4")).toBe(
      "Camera clip 2026-11-28 14.05.mp4",
    );
    expect(clipFileName("screen", new Date(2027, 0, 3, 9, 0), "mp4")).toBe(
      "Screen recording 2027-01-03 09.00.mp4",
    );
  });

  it("picks the extension from the kind and the format", () => {
    expect(clipExtension("voice", { mimeType: "audio/mp4" })).toBe("m4a");
    expect(clipExtension("voice", "wav")).toBe("wav");
    expect(clipExtension("camera", { mimeType: "video/mp4" })).toBe("mp4");
    expect(clipExtension("screen", { mimeType: "video/mp4" })).toBe("mp4");
  });
});

// The wording TestClipPreviewWording holds the server to
// (internal/chat/clips_internal_test.go).
describe("clipLabel", () => {
  it("names the kind and the length", () => {
    expect(clipLabel(ClipKind.VOICE, 42_000)).toBe("Voice clip, 0:42");
    expect(clipLabel(ClipKind.SCREEN, 151_000)).toBe("Screen recording, 2:31");
    expect(clipLabel(ClipKind.CAMERA, 60_000)).toBe("Camera clip, 1:00");
  });

  it("names the kind alone when the length is unknown", () => {
    expect(clipLabel(ClipKind.CAMERA, 0)).toBe("Camera clip");
    expect(clipLabel(ClipKind.VOICE, -5)).toBe("Voice clip");
  });

  it("rounds to the nearest second, and never to 0:00", () => {
    expect(clipLabel(ClipKind.VOICE, 1)).toBe("Voice clip, 0:01");
    expect(clipLabel(ClipKind.VOICE, 499)).toBe("Voice clip, 0:01");
    expect(clipLabel(ClipKind.VOICE, 1499)).toBe("Voice clip, 0:01");
    expect(clipLabel(ClipKind.VOICE, 1500)).toBe("Voice clip, 0:02");
    expect(clipLabel(ClipKind.VOICE, 59_500)).toBe("Voice clip, 1:00");
    expect(clipLabel(ClipKind.VOICE, 3_600_000)).toBe("Voice clip, 60:00");
  });

  it("is empty for a file that is not a clip", () => {
    expect(clipLabel(ClipKind.UNSPECIFIED, 42_000)).toBe("");
  });
});

describe("clipLength and clock", () => {
  it("writes whole seconds as m:ss", () => {
    expect(clock(0)).toBe("0:00");
    expect(clock(14)).toBe("0:14");
    expect(clock(600)).toBe("10:00");
  });

  it("is empty for an unknown length", () => {
    expect(clipLength(0)).toBe("");
    expect(clipLength(42_400)).toBe("0:42");
  });
});

describe("clipName", () => {
  it("names each kind in words", () => {
    expect(clipName("voice")).toBe("Voice clip");
    expect(clipName("camera")).toBe("Camera clip");
    expect(clipName("screen")).toBe("Screen recording");
  });
});

describe("clipKindName", () => {
  it("names each wire kind", () => {
    expect(clipKindName(ClipKind.VOICE)).toBe("voice");
    expect(clipKindName(ClipKind.CAMERA)).toBe("camera");
    expect(clipKindName(ClipKind.SCREEN)).toBe("screen");
    expect(clipKindName(ClipKind.UNSPECIFIED)).toBeNull();
  });
});
