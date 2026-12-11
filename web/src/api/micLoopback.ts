import { MIC_SEND, micSendDifferences } from "./voiceSend";

// The microphone as a listener in the room would get it, without a
// room: the track is sent from one RTCPeerConnection in this page to
// another, with the call's send settings (MIC_SEND, api/voiceSend.ts),
// and what the far one decodes is handed back. So it has been through
// the Opus encoder at the call's bitrate, silence-skipping, and the
// receiving browser's decoder and smoothing; it has not met a network,
// so no loss and no delay. No ICE servers are given and only host
// candidates are passed across: nothing leaves this machine.
// docs/architecture/voice.md → The camera and microphone check.

// How long the two connections may take to reach each other.
const CONNECT_TIMEOUT_MS = 5_000;

// Whether an ICE candidate line names an address of this machine itself
// (no server was asked, so nothing else is expected).
export function isHostCandidate(candidate: string): boolean {
  return /\btyp host\b/.test(candidate);
}

// One a=fmtp line's parameters with the call's choices written in:
// usedtx as MIC_SEND.dtx says, stereo as MIC_SEND.stereo says.
function sendParams(config: string): string {
  const params = config
    .split(";")
    .map((param) => param.trim())
    .filter(
      (param) =>
        param !== "" &&
        !param.startsWith("usedtx=") &&
        !param.startsWith("stereo=") &&
        !param.startsWith("sprop-stereo="),
    );
  if (MIC_SEND.dtx) params.push("usedtx=1");
  if (MIC_SEND.stereo) params.push("stereo=1");
  return params.join(";");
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

// One audio m-section of an answer, saying what the call's server says
// of the microphone: Opus with the call's parameters, and RED first
// among the codecs where the section has it (the sender sends as the
// first one listed).
function sendSection(section: string, newline: string): string {
  const lines = section.split(newline);
  if (!lines[0].startsWith("m=audio ")) return section;
  const opus = payloadType(lines, "opus");
  if (!opus) return section;

  const prefix = `a=fmtp:${opus} `;
  const fmtp = lines.findIndex((line) => line.startsWith(prefix));
  if (fmtp >= 0) {
    lines[fmtp] = prefix + sendParams(lines[fmtp].slice(prefix.length));
  } else {
    const params = sendParams("");
    const rtpmap = lines.findIndex((line) =>
      line.startsWith(`a=rtpmap:${opus} `),
    );
    if (params) lines.splice(rtpmap + 1, 0, prefix + params);
  }

  const red = payloadType(lines, "red");
  if (red) {
    // m=audio <port> <proto> <payload types…>
    const [media, port, proto, ...payloads] = lines[0].split(" ");
    const others = payloads.filter((payload) => payload !== red);
    const ordered = MIC_SEND.red ? [red, ...others] : [...others, red];
    lines[0] = [media, port, proto, ...ordered].join(" ");
  }
  return lines.join(newline);
}

// An answer's SDP rewritten to say of every audio line what the call's
// server says of the microphone. Everything else is left as it was.
export function micSendAnswer(sdp: string): string {
  const newline = sdp.includes("\r\n") ? "\r\n" : "\n";
  return sdp
    .split(new RegExp(`${newline}(?=m=)`))
    .map((section) => sendSection(section, newline))
    .join(newline);
}

export interface MicLoopback {
  // The far end's track: the microphone as received.
  received: MediaStreamTrack;
  // Where the sender's cap, or the answer as the browser took it,
  // differs from MIC_SEND (the answer is the one written here, so this
  // catches a cap not taken and a browser without RED or Opus); empty when the
  // loopback sends as the call does.
  differences: string[];
  // Closes both connections and stops the received track. The track
  // that was sent is its owner's to stop.
  close: () => void;
}

// Sends the track across and resolves once the far end is connected.
// Rejects, with everything closed, when the two cannot connect or the
// signal is aborted first.
export async function openMicLoopback(
  track: MediaStreamTrack,
  signal: AbortSignal,
): Promise<MicLoopback> {
  const near = new RTCPeerConnection({ iceServers: [] });
  const far = new RTCPeerConnection({ iceServers: [] });
  const arrived: { track: MediaStreamTrack | null } = { track: null };
  const close = () => {
    near.close();
    far.close();
    arrived.track?.stop();
  };
  // A test that ends while the two are still connecting closes them at
  // once; what was under way then fails on a closed connection, or at
  // the timeout, and nobody is waiting for it.
  signal.addEventListener("abort", close);
  try {
    if (signal.aborted) throw new Error("the loopback was not wanted");
    const cross =
      (to: RTCPeerConnection) => (event: RTCPeerConnectionIceEvent) => {
        const candidate = event.candidate;
        if (!candidate || !isHostCandidate(candidate.candidate)) return;
        // A candidate that arrives after the close is of no use to anyone.
        to.addIceCandidate(candidate).catch(() => {});
      };
    near.onicecandidate = cross(far);
    far.onicecandidate = cross(near);
    far.ontrack = (event) => {
      arrived.track = event.track;
    };

    const transceiver = near.addTransceiver(track, {
      direction: "sendonly",
      sendEncodings: [{ maxBitrate: MIC_SEND.maxBitrate }],
    });
    const connected = whenConnected(near);
    // Awaited below; a failure before then must not leave it unhandled.
    connected.catch(() => {});
    await near.setLocalDescription(await near.createOffer());
    if (!near.localDescription) throw new Error("the loopback made no offer");
    await far.setRemoteDescription(near.localDescription);
    const answer = await far.createAnswer();
    await far.setLocalDescription(answer);
    // What the sender is told is the far end's answer with the call's
    // send settings written in, as the call's server would answer; the
    // far end decodes either way.
    await near.setRemoteDescription({
      type: "answer",
      sdp: micSendAnswer(answer.sdp ?? ""),
    });
    await connected;
    const received = arrived.track;
    if (!received) throw new Error("the loopback received no track");

    const differences = micSendDifferences({
      maxBitrate: transceiver.sender.getParameters().encodings[0]?.maxBitrate,
      answerSdp: near.remoteDescription?.sdp,
      mid: transceiver.mid,
    });
    return { received, differences, close };
  } catch (err) {
    close();
    throw err;
  }
}

function whenConnected(peer: RTCPeerConnection): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("the loopback did not connect")),
      CONNECT_TIMEOUT_MS,
    );
    peer.addEventListener("connectionstatechange", () => {
      const state = peer.connectionState;
      if (state === "connected") {
        clearTimeout(timer);
        resolve();
      } else if (state === "failed" || state === "closed") {
        clearTimeout(timer);
        reject(new Error(`the loopback ${state}`));
      }
    });
  });
}
