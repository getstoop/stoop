import {
  AudioPresets,
  type LocalTrackPublication,
  type Room,
} from "livekit-client";
import { describe, expect, it, vi } from "vitest";
import {
  checkMicPublication,
  MIC_PUBLISH,
  MIC_SEND,
  micSendDifferences,
} from "./voiceSend";

// The server's answer, trimmed to what matters, as LiveKit 1.13.6 gave
// it for a mono mic published with MIC_PUBLISH from Chromium: a
// placeholder audio m-line first (mid 1), then the mic's (mid 7), RED
// ahead of Opus.
function answer(micOpusFmtp: string, { red = true } = {}): string {
  const mic = [
    `m=audio 9 UDP/TLS/RTP/SAVPF ${red ? "63 " : ""}111 0 8`,
    "a=mid:7",
    "a=recvonly",
    ...(red ? ["a=rtpmap:63 red/48000/2", "a=fmtp:63 111/111"] : []),
    "a=rtpmap:111 opus/48000/2",
    "a=rtcp-fb:111 nack",
    `a=fmtp:111 ${micOpusFmtp}`,
    "a=rtpmap:0 PCMU/8000",
  ];
  return [
    "v=0",
    "o=- 1 2 IN IP4 0.0.0.0",
    "s=-",
    "m=audio 9 UDP/TLS/RTP/SAVPF 111 63 0 8",
    "a=mid:1",
    "a=rtpmap:111 opus/48000/2",
    "a=fmtp:111 minptime=10;stereo=1;useinbandfec=1",
    ...mic,
    "",
  ].join("\r\n");
}

const MONO = "minptime=10;usedtx=1;useinbandfec=1";

function observed(
  overrides: Partial<Parameters<typeof micSendDifferences>[0]>,
) {
  return {
    maxBitrate: 48_000,
    answerSdp: answer(MONO),
    mid: "7",
    ...overrides,
  };
}

describe("MIC_SEND", () => {
  it("states what LiveKit picked for a mono mic before Stoop did", () => {
    expect(MIC_SEND).toEqual({
      maxBitrate: 48_000,
      dtx: true,
      red: true,
      stereo: false,
    });
    // Its "music" preset, the default audio preset.
    expect(MIC_SEND.maxBitrate).toBe(AudioPresets.music.maxBitrate);
  });

  it("is what the mic's publish passes", () => {
    expect(MIC_PUBLISH).toEqual({
      audioPreset: { maxBitrate: 48_000 },
      dtx: true,
      red: true,
      forceStereo: false,
    });
  });
});

describe("micSendDifferences", () => {
  it("finds none when the mic went out as stated", () => {
    expect(micSendDifferences(observed({}))).toEqual([]);
  });

  it("reads the mic's own m-line, not the placeholder before it", () => {
    // The placeholder at mid 1 says stereo and no DTX.
    expect(micSendDifferences(observed({ mid: "1" }))).toEqual([
      "usedtx=1 is missing",
      "stereo=1 is present",
      "RED is missing",
    ]);
  });

  it("matches the mid whole", () => {
    expect(micSendDifferences(observed({ mid: "71" }))).toEqual([
      "the answer has no m-line with mid 71",
    ]);
  });

  it("reads LF-only SDP as well as CRLF", () => {
    const answerSdp = answer(MONO).replaceAll("\r\n", "\n");
    expect(micSendDifferences(observed({ answerSdp }))).toEqual([]);
  });

  it("reports a stereo answer", () => {
    // What a two-channel track gets, whatever forceStereo says.
    const answerSdp = answer(
      "maxaveragebitrate=510000;minptime=10;stereo=1;usedtx=1;useinbandfec=1",
    );
    expect(micSendDifferences(observed({ answerSdp }))).toEqual([
      "stereo=1 is present",
    ]);
  });

  it("does not count stereo=0 as stereo", () => {
    const answerSdp = answer("minptime=10;stereo=0;usedtx=1;useinbandfec=1");
    expect(micSendDifferences(observed({ answerSdp }))).toEqual([]);
  });

  it("reports DTX off", () => {
    const answerSdp = answer("minptime=10;useinbandfec=1");
    expect(micSendDifferences(observed({ answerSdp }))).toEqual([
      "usedtx=1 is missing",
    ]);
  });

  it("reports RED missing", () => {
    const answerSdp = answer(MONO, { red: false });
    expect(micSendDifferences(observed({ answerSdp }))).toEqual([
      "RED is missing",
    ]);
  });

  it("reports another bitrate cap, or none", () => {
    expect(micSendDifferences(observed({ maxBitrate: 64_000 }))).toEqual([
      "max bitrate is 64000, expected 48000",
    ]);
    expect(micSendDifferences(observed({ maxBitrate: undefined }))).toEqual([
      "max bitrate is unset, expected 48000",
    ]);
  });

  it("says so when there is nothing to compare", () => {
    expect(micSendDifferences(observed({ answerSdp: undefined }))).toEqual([
      "no answer for the microphone's m-line",
    ]);
    expect(micSendDifferences(observed({ mid: null }))).toEqual([
      "no answer for the microphone's m-line",
    ]);
  });

  it("says so when the mic's m-line has no Opus", () => {
    const answerSdp = answer(MONO).replaceAll("opus/48000/2", "G722/8000");
    expect(micSendDifferences(observed({ answerSdp }))).toEqual([
      "the answer has no Opus for the microphone",
    ]);
  });
});

// Just enough of a room and a publication for the check to read: the
// sender, the publisher's transceivers and its remote description.
function published(answerSdp: string, maxBitrate = 48_000) {
  const sender = { getParameters: () => ({ encodings: [{ maxBitrate }] }) };
  const room = {
    engine: {
      pcManager: {
        publisher: {
          getTransceivers: () => [{ sender, mid: "7" }],
          getRemoteDescription: () => ({ sdp: answerSdp }),
        },
      },
    },
  } as unknown as Room;
  const publication = {
    source: "microphone",
    track: { sender },
  } as unknown as LocalTrackPublication;
  return { room, publication };
}

describe("checkMicPublication", () => {
  it("stays quiet when the mic went out as stated", () => {
    const warn = vi.fn();
    const { room, publication } = published(answer(MONO));
    checkMicPublication(room, publication, warn);
    expect(warn).not.toHaveBeenCalled();
  });

  it("warns once with the differences", () => {
    const warn = vi.fn();
    const { room, publication } = published(answer(MONO), 64_000);
    checkMicPublication(room, publication, warn);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][1]).toEqual({
      differences: ["max bitrate is 64000, expected 48000"],
    });
  });

  it("leaves other sources alone", () => {
    const warn = vi.fn();
    const { room } = published(answer(MONO), 64_000);
    const publication = {
      source: "screen_share_audio",
    } as unknown as LocalTrackPublication;
    checkMicPublication(room, publication, warn);
    expect(warn).not.toHaveBeenCalled();
  });

  it("never throws when LiveKit's internals have moved", () => {
    const warn = vi.fn();
    const { publication } = published(answer(MONO));
    const room = {
      get engine(): never {
        throw new Error("renamed");
      },
    } as unknown as Room;
    expect(() => checkMicPublication(room, publication, warn)).not.toThrow();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toBe(
      "Could not check how the microphone is sent:",
    );
  });
});
