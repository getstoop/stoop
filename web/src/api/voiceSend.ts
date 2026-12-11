import type {
  LocalTrackPublication,
  Room,
  TrackPublishOptions,
} from "livekit-client";

// How the microphone is sent: stated here rather than left to LiveKit's
// defaults, so that a change upstream of the publish cannot change it
// unnoticed (docs/architecture/voice.md → How the microphone is sent).
// The values are the ones LiveKit picked for a mono microphone before
// Stoop stated them, so stating them changed nothing anyone can hear.
export const MIC_SEND = {
  // Opus's bitrate cap, in bits per second: LiveKit's "music" preset.
  maxBitrate: 48_000,
  // Silence is not sent (Opus DTX).
  dtx: true,
  // Each packet carries a copy of the one before (RED), against loss.
  red: true,
  // One channel. LiveKit's own defaults say the same today; stating it
  // here means it does not rest on a library default that could change.
  // It is not the whole story: the client also tells the server the
  // track's channel count, and the server answers stereo=1 for two
  // whatever this says. A mic routed through Web Audio reports two
  // unless its node is set to one, and the development check below
  // says so.
  stereo: false,
} as const;

// The same, as the options every publish of the microphone passes.
// Only the microphone's: a shared screen's audio is published with the
// room's defaults, as before.
export const MIC_PUBLISH: TrackPublishOptions = {
  audioPreset: { maxBitrate: MIC_SEND.maxBitrate },
  dtx: MIC_SEND.dtx,
  red: MIC_SEND.red,
  forceStereo: MIC_SEND.stereo,
};

// What was negotiated for the microphone, read off the live connection:
// the sender's bitrate cap, the server's answer and the mic's m-line id.
export interface MicSendObserved {
  maxBitrate: number | undefined;
  answerSdp: string | undefined;
  mid: string | null | undefined;
}

// The m-section of an SDP whose a=mid is the one given, as its lines.
function mediaSection(sdp: string, mid: string): string[] | null {
  const sections = sdp.split(/\r?\n(?=m=)/);
  for (const section of sections) {
    const lines = section.split(/\r?\n/);
    if (lines.includes(`a=mid:${mid}`)) return lines;
  }
  return null;
}

// The payload type an a=rtpmap line gives a codec, by name.
function payloadType(lines: string[], codec: string): string | null {
  const pattern = new RegExp(`^a=rtpmap:(\\d+) ${codec}/`, "i");
  for (const line of lines) {
    const match = pattern.exec(line);
    if (match) return match[1];
  }
  return null;
}

// An a=fmtp line's parameters, as a map.
function fmtpParams(lines: string[], payload: string): Map<string, string> {
  const params = new Map<string, string>();
  const prefix = `a=fmtp:${payload} `;
  const line = lines.find((candidate) => candidate.startsWith(prefix));
  if (!line) return params;
  for (const pair of line.slice(prefix.length).split(";")) {
    const [key, value = ""] = pair.trim().split("=");
    if (key) params.set(key, value);
  }
  return params;
}

// Where what was negotiated differs from MIC_SEND, one sentence each;
// empty when it all matches.
export function micSendDifferences(observed: MicSendObserved): string[] {
  const differences: string[] = [];
  if (observed.maxBitrate !== MIC_SEND.maxBitrate) {
    differences.push(
      `max bitrate is ${observed.maxBitrate ?? "unset"}, expected ${MIC_SEND.maxBitrate}`,
    );
  }
  if (!observed.answerSdp || !observed.mid) {
    differences.push("no answer for the microphone's m-line");
    return differences;
  }
  const lines = mediaSection(observed.answerSdp, observed.mid);
  if (!lines) {
    differences.push(`the answer has no m-line with mid ${observed.mid}`);
    return differences;
  }
  const opus = payloadType(lines, "opus");
  if (!opus) {
    differences.push("the answer has no Opus for the microphone");
    return differences;
  }
  const params = fmtpParams(lines, opus);
  const dtx = params.get("usedtx") === "1";
  if (dtx !== MIC_SEND.dtx) {
    differences.push(`usedtx=1 is ${dtx ? "present" : "missing"}`);
  }
  const stereo = params.get("stereo") === "1";
  if (stereo !== MIC_SEND.stereo) {
    differences.push(`stereo=1 is ${stereo ? "present" : "missing"}`);
  }
  const red = payloadType(lines, "red") !== null;
  if (red !== MIC_SEND.red) {
    differences.push(`RED is ${red ? "present" : "missing"}`);
  }
  return differences;
}

type Warn = (message: string, detail?: unknown) => void;

// One publication, checked: compare what was negotiated with MIC_SEND
// and warn once on any difference. It runs inside LiveKit's own event
// and reads the publisher connection through room.engine, which
// LiveKit does not promise to keep, so it never throws: a check that
// cannot run says so once and leaves the publish alone.
export function checkMicPublication(
  room: Room,
  publication: LocalTrackPublication,
  warn: Warn,
) {
  try {
    if (publication.source !== "microphone") return;
    const sender = publication.track?.sender;
    const publisher = room.engine.pcManager?.publisher;
    const transceiver = publisher
      ?.getTransceivers()
      .find((candidate) => candidate.sender === sender);
    const differences = micSendDifferences({
      maxBitrate: sender?.getParameters().encodings[0]?.maxBitrate,
      answerSdp: publisher?.getRemoteDescription()?.sdp,
      mid: transceiver?.mid,
    });
    if (differences.length === 0) return;
    warn("The microphone is not sent as api/voiceSend.ts says:", {
      differences,
    });
  } catch (err) {
    warn("Could not check how the microphone is sent:", err);
  }
}

// Development builds only: check every publish of the microphone.
export function watchMicSend(room: Room) {
  if (!import.meta.env.DEV) return;
  room.on("localTrackPublished", (publication: LocalTrackPublication) =>
    // A warning, not a log: it only ever fires in development, and only
    // when the microphone is sent otherwise than MIC_SEND says.
    checkMicPublication(room, publication, console.warn),
  );
}
