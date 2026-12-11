// The microphone check's loopback: the answer its sender is given must
// say what the call's server says of the microphone. The rewriting is
// pure, and what it writes is held here to the call's own comparison
// (micSendDifferences), so the rewriting and MIC_SEND cannot drift apart
// unnoticed.

import { describe, expect, it } from "vitest";
import { isHostCandidate, micSendAnswer } from "./micLoopback";
import { MIC_SEND, micSendDifferences } from "./voiceSend";

// An answer as Chromium writes one for a single received audio line.
const answer = (audio: string[]) =>
  [
    "v=0",
    "o=- 4611731400430051336 2 IN IP4 127.0.0.1",
    "s=-",
    "t=0 0",
    "a=group:BUNDLE 0",
    ...audio,
    "",
  ].join("\r\n");

const CHROMIUM = [
  "m=audio 9 UDP/TLS/RTP/SAVPF 111 63 9 0 8 13 110 126",
  "c=IN IP4 0.0.0.0",
  "a=rtcp:9 IN IP4 0.0.0.0",
  "a=mid:0",
  "a=recvonly",
  "a=rtcp-mux",
  "a=rtpmap:111 opus/48000/2",
  "a=rtcp-fb:111 transport-cc",
  "a=fmtp:111 minptime=10;useinbandfec=1",
  "a=rtpmap:63 red/48000/2",
  "a=fmtp:63 111/111",
  "a=rtpmap:9 G722/8000",
  "a=rtpmap:0 PCMU/8000",
];

const line = (sdp: string, start: string) =>
  sdp.split("\r\n").find((candidate) => candidate.startsWith(start));

const observed = (sdp: string) => ({
  maxBitrate: MIC_SEND.maxBitrate,
  answerSdp: sdp,
  mid: "0",
});

describe("micSendAnswer", () => {
  it("makes a plain answer match how the call sends the microphone", () => {
    const plain = answer(CHROMIUM);
    expect(micSendDifferences(observed(plain))).not.toEqual([]);
    expect(micSendDifferences(observed(micSendAnswer(plain)))).toEqual([]);
  });

  it("turns silence-skipping on and keeps Opus's other parameters", () => {
    const sdp = micSendAnswer(answer(CHROMIUM));
    expect(line(sdp, "a=fmtp:111 ")).toBe(
      "a=fmtp:111 minptime=10;useinbandfec=1;usedtx=1",
    );
  });

  it("takes stereo out", () => {
    const stereo = CHROMIUM.map((entry) =>
      entry.startsWith("a=fmtp:111 ")
        ? "a=fmtp:111 minptime=10;stereo=1;sprop-stereo=1;useinbandfec=1;usedtx=0"
        : entry,
    );
    const sdp = micSendAnswer(answer(stereo));
    expect(line(sdp, "a=fmtp:111 ")).toBe(
      "a=fmtp:111 minptime=10;useinbandfec=1;usedtx=1",
    );
    expect(micSendDifferences(observed(sdp))).toEqual([]);
  });

  it("puts RED first among the codecs, which is what the sender sends", () => {
    const sdp = micSendAnswer(answer(CHROMIUM));
    expect(line(sdp, "m=audio ")).toBe(
      "m=audio 9 UDP/TLS/RTP/SAVPF 63 111 9 0 8 13 110 126",
    );
    // RED's own line, which names Opus as what it carries, is untouched.
    expect(line(sdp, "a=fmtp:63 ")).toBe("a=fmtp:63 111/111");
  });

  it("leaves the codecs in order where the browser offers no RED", () => {
    const withoutRed = CHROMIUM.filter((entry) => !entry.includes(":63 ")).map(
      (entry) =>
        entry.startsWith("m=audio ")
          ? "m=audio 9 UDP/TLS/RTP/SAVPF 111 9 0 8 13 110 126"
          : entry,
    );
    const sdp = micSendAnswer(answer(withoutRed));
    expect(line(sdp, "m=audio ")).toBe(
      "m=audio 9 UDP/TLS/RTP/SAVPF 111 9 0 8 13 110 126",
    );
    expect(line(sdp, "a=fmtp:111 ")).toContain("usedtx=1");
    // The call's comparison says so, as it would of the call.
    expect(micSendDifferences(observed(sdp))).toEqual(["RED is missing"]);
  });

  it("writes Opus's parameters where the answer gave none", () => {
    const bare = CHROMIUM.filter((entry) => !entry.startsWith("a=fmtp:111 "));
    const lines = micSendAnswer(answer(bare)).split("\r\n");
    const rtpmap = lines.indexOf("a=rtpmap:111 opus/48000/2");
    expect(lines[rtpmap + 1]).toBe("a=fmtp:111 usedtx=1");
  });

  it("touches nothing but audio lines", () => {
    const video = [
      "m=video 9 UDP/TLS/RTP/SAVPF 96",
      "a=mid:1",
      "a=rtpmap:96 VP8/90000",
    ];
    const plain = answer([...CHROMIUM, ...video]);
    const sdp = micSendAnswer(plain);
    expect(sdp.slice(sdp.indexOf("m=video"))).toBe(
      plain.slice(plain.indexOf("m=video")),
    );
    expect(sdp.slice(0, sdp.indexOf("m=audio"))).toBe(
      plain.slice(0, plain.indexOf("m=audio")),
    );
    expect(sdp.endsWith("\r\n")).toBe(true);
  });

  it("is settled: a second pass changes nothing", () => {
    const once = micSendAnswer(answer(CHROMIUM));
    expect(micSendAnswer(once)).toBe(once);
  });

  it("reads an SDP with bare newlines too", () => {
    const plain = answer(CHROMIUM).replaceAll("\r\n", "\n");
    const sdp = micSendAnswer(plain);
    expect(sdp).toContain("a=fmtp:111 minptime=10;useinbandfec=1;usedtx=1\n");
    expect(sdp).not.toContain("\r");
  });
});

describe("isHostCandidate", () => {
  it("passes an address of this machine", () => {
    expect(
      isHostCandidate(
        "candidate:1 1 udp 2113937151 0f4a2b1c-9d3e.local 54321 typ host generation 0",
      ),
    ).toBe(true);
    expect(
      isHostCandidate(
        "candidate:2 1 udp 2122260223 192.168.1.20 50000 typ host",
      ),
    ).toBe(true);
  });

  it("stops anything a server would have found", () => {
    expect(
      isHostCandidate(
        "candidate:3 1 udp 1686052607 203.0.113.7 50000 typ srflx raddr 192.168.1.20 rport 50000",
      ),
    ).toBe(false);
    expect(
      isHostCandidate(
        "candidate:4 1 udp 41885439 198.51.100.9 3478 typ relay raddr 0.0.0.0 rport 0",
      ),
    ).toBe(false);
    expect(isHostCandidate("")).toBe(false);
  });
});
