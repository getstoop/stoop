import { ConnectError } from "@connectrpc/connect";
import type {
  LocalAudioTrack,
  LocalTrackPublication,
  Participant,
  RemoteAudioTrack,
  RemoteTrack,
  RemoteTrackPublication,
  Room,
  Track,
  TrackPublication,
} from "livekit-client";
import { trackKey, useVoiceStore } from "../stores/voice";
import { voiceClient } from "./clients";
import { socketUrl } from "./origin";
import { CALL_CAMERA } from "./outgoingCamera";
import { outgoingMicCapture } from "./outgoingMic";
import { shellPicksShareMode, shellShareMode } from "./platform";
import {
  SCREEN_SHARE_CEILING,
  SCREEN_SHARE_MODES,
  screenShareConstraints,
} from "./screenShareMode";
import {
  buildVoiceChain,
  disconnectVoiceChain,
  setChainGain,
  unlinkVoiceChain,
  type VoiceChain,
} from "./voiceChain";
import { cancelCues, cue, setCueOutput } from "./voiceCues";
import { stopLocalLevel, syncLocalLevel } from "./voiceLevel";
import { watchNoiseRemoval } from "./voiceNoiseRemoval";
import { MIC_PUBLISH, watchMicSend } from "./voiceSend";
import { gainFor, useVoiceVolumeStore } from "./voiceVolume";
import { sendClientEvent } from "./ws";

// The LiveKit side of voice. One Room at a time; joining another channel
// leaves the current one first. Remote audio plays through hidden <audio>
// elements appended to a container on <body>, mixed through Web Audio,
// each voice through a chain of our own (api/voiceChain.ts) so the volume
// can go past what an element allows, a boosted shout does not clip and,
// behind a switch, voices are evened;
// video (cameras, screen shares, our own included) goes into the voice
// store's track registry, which the stage renders. Our presence in the
// channel — mute, deafen, camera, sharing — is reported to the gateway
// (VoiceState) once LiveKit is connected, and again on every WebSocket
// reconnect.

let room: Room | null = null;
// The AudioContext the room mixes through. Ours rather than LiveKit's,
// so the chain's nodes can be made from the same one the tracks are
// connected to; created with the room and closed with it.
let audioContext: AudioContext | null = null;
const audioTracks = new Map<RemoteAudioTrack, HTMLMediaElement>();
const audioChains = new Map<RemoteAudioTrack, VoiceChain>();

// livekit-client is ~300 kB; load it on first use so text-only sessions
// never fetch it.
const livekit = () => import("livekit-client");

// How long a join may take before we give up. livekit-client's own
// peer-connection timeout is 15 s, but on some platforms it keeps
// retrying internally instead of failing, and "Connecting…" forever is
// worse than an honest error.
const JOIN_TIMEOUT_MS = 30_000;

class JoinTimeoutError extends Error {
  constructor() {
    super("timed out");
  }
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new JoinTimeoutError()), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

// Turn a failed join into something a person can act on. Signaling
// reached the server (we have a token and the room answered), so a
// timeout or a peer-connection failure means the *media* path is the
// problem — the classic HTTP-only tunnel / CGNAT case.
const mediaPathHelp =
  "Couldn't establish an audio connection: the server's voice ports aren't reachable from this network. Voice needs a direct path to the server or a TURN relay — see the self-hosting guide.";

function describeJoinError(
  err: unknown,
  lk: Awaited<ReturnType<typeof livekit>>,
): string {
  if (err instanceof ConnectError) return err.rawMessage;
  if (err instanceof JoinTimeoutError) return mediaPathHelp;
  if (err instanceof lk.ConnectionError) {
    switch (err.reason) {
      case lk.ConnectionErrorReason.Timeout:
      case lk.ConnectionErrorReason.InternalError:
        return mediaPathHelp;
      case lk.ConnectionErrorReason.NotAllowed:
        return "The voice server rejected the session token.";
      case lk.ConnectionErrorReason.ServerUnreachable:
      case lk.ConnectionErrorReason.WebSocket:
        return "Couldn't reach the voice server's signaling endpoint.";
      default:
        return err.message;
    }
  }
  return err instanceof Error ? err.message : String(err);
}

function signalingUrl(urlOrPath: string): string {
  if (/^wss?:\/\//.test(urlOrPath)) return urlOrPath;
  return socketUrl(urlOrPath);
}

function audioContainer(): HTMLElement {
  let el = document.getElementById("voice-audio");
  if (!el) {
    el = document.createElement("div");
    el.id = "voice-audio";
    el.hidden = true;
    document.body.appendChild(el);
  }
  return el;
}

// ctx is the room's context, handed down from the join so that a track
// always has one to build from: the room cannot exist without it.
function attachAudio(track: RemoteTrack, ctx: AudioContext) {
  if (track.kind !== "audio") return;
  const audio = track as RemoteAudioTrack;
  // The chain goes in before the element: attaching is what connects the
  // track through the context, plugins included, and LiveKit keeps the
  // element itself muted from then on. Setting the plugins afterwards
  // would work too, at the cost of wiring the track twice.
  const chain = buildVoiceChain(ctx, playbackGain(), chainOptions());
  audioChains.set(audio, chain);
  audio.setWebAudioPlugins(chain.nodes);
  const el = audio.attach();
  audioTracks.set(audio, el);
  audioContainer().appendChild(el);
}

function detachAudio(track: RemoteTrack) {
  for (const el of track.detach()) el.remove();
  audioTracks.delete(track as RemoteAudioTrack);
  const chain = audioChains.get(track as RemoteAudioTrack);
  if (chain) disconnectVoiceChain(chain);
  audioChains.delete(track as RemoteAudioTrack);
}

function detachAll() {
  for (const el of audioTracks.values()) el.remove();
  audioTracks.clear();
  for (const chain of audioChains.values()) disconnectVoiceChain(chain);
  audioChains.clear();
  // LiveKit closes a context it made when the room disconnects; one it
  // was handed is left to its owner.
  audioContext?.close().catch(() => {});
  audioContext = null;
  useVoiceStore.getState().clearTracks();
}

// What every remote voice plays at: the chosen volume (api/voiceVolume.ts),
// or silence while deafened. It drives our gain node in each track's
// chain, never LiveKit's setVolume: the limiter has to come after the
// volume, and LiveKit's own gain node, left at 1, is the one thing past
// the chain (docs/architecture/voice.md → Voice volume).
function playbackGain(): number {
  if (useVoiceStore.getState().deafened) return 0;
  return gainFor(useVoiceVolumeStore.getState().volume);
}

// Whether each chain leads with the evener (api/voiceVolume.ts).
function chainOptions() {
  return { evenOut: useVoiceVolumeStore.getState().evenOut };
}

function applyPlaybackGain() {
  const gain = playbackGain();
  for (const chain of audioChains.values()) setChainGain(chain, gain);
}

// The "Even out voices" switch flipped: every chain playing is replaced
// whole. The old one is disconnected and a new one built at the gain of
// the moment (volume, or 0 while deafened) and handed to LiveKit, which
// drops its own source and gain node and wires the new nodes between
// fresh ones; nothing of the old chain is left connected or referenced.
// A whole rebuild rather than splicing the evener in and out of a kept
// chain: that would mean choosing which edges to keep, and a stale one
// is a leak nobody can see. It is synchronous, so nothing goes quiet.
// A flip while audio is blocked also resumes the context (LiveKit's
// connectWebAudio calls resume()), so sound can start without the chip;
// harmless, since the flip is itself a click.
function rebuildAudio() {
  const ctx = audioContext;
  if (!ctx) return;
  const gain = playbackGain();
  const options = chainOptions();
  for (const [track, chain] of audioChains) {
    disconnectVoiceChain(chain);
    const next = buildVoiceChain(ctx, gain, options);
    audioChains.set(track, next);
    track.setWebAudioPlugins(next.nodes);
  }
}

// After LiveKit has rewired every track (its startAudio does, whether
// from resumeAudio or on its own when it opens a mic or a shared
// screen's audio), connect each chain again from a clean slate, so the
// edge to the gain node it replaced does not pile up (unlinkVoiceChain).
// setWebAudioPlugins with the same nodes is LiveKit's public way to
// redo the wiring; it is synchronous, so nothing goes quiet.
function relinkAudio() {
  for (const [track, chain] of audioChains) {
    unlinkVoiceChain(chain);
    track.setWebAudioPlugins(chain.nodes);
  }
}

useVoiceVolumeStore.subscribe((state, prev) => {
  if (state.evenOut !== prev.evenOut) rebuildAudio();
  else applyPlaybackGain();
});

// Video tracks go to the registry; the stage attaches them to elements.
function videoSource(source: Track.Source): "camera" | "screen" | null {
  switch (source) {
    case "camera":
      return "camera";
    case "screen_share":
      return "screen";
    default:
      return null;
  }
}

function registerVideo(
  track: Track,
  source: Track.Source,
  participantId: string,
  local: boolean,
) {
  const src = videoSource(source);
  if (!src) return;
  useVoiceStore.getState().setTrack({
    key: trackKey(participantId, src),
    participantId,
    source: src,
    track,
    local,
  });
}

function unregisterVideo(source: Track.Source, participantId: string) {
  const src = videoSource(source);
  if (src) useVoiceStore.getState().removeTrack(trackKey(participantId, src));
}

function onTrackSubscribed(
  track: RemoteTrack,
  pub: RemoteTrackPublication,
  participant: Participant,
  ctx: AudioContext,
) {
  if (track.kind === "audio") attachAudio(track, ctx);
  else registerVideo(track, pub.source, participant.identity, false);
}

function onTrackUnsubscribed(
  track: RemoteTrack,
  pub: RemoteTrackPublication,
  participant: Participant,
) {
  if (track.kind === "audio") detachAudio(track);
  else unregisterVideo(pub.source, participant.identity);
}

function onLocalPublished(pub: LocalTrackPublication) {
  if (pub.track && pub.kind === "video" && room) {
    registerVideo(pub.track, pub.source, room.localParticipant.identity, true);
  }
}

// A camera turned off is a *muted* track, not an unpublished one (the
// publication stays so it can come back fast): a muted video track
// leaves the stage, an unmuted one returns.
function onTrackMuted(pub: TrackPublication, participant: Participant) {
  if (pub.kind === "video") unregisterVideo(pub.source, participant.identity);
}

function onTrackUnmuted(pub: TrackPublication, participant: Participant) {
  if (pub.kind === "video" && pub.track && room) {
    registerVideo(
      pub.track,
      pub.source,
      participant.identity,
      participant.identity === room.localParticipant.identity,
    );
  }
}

// Also fires when the browser's own "Stop sharing" ends a screen share.
function onLocalUnpublished(pub: LocalTrackPublication) {
  if (pub.kind !== "video" || !room) return;
  unregisterVideo(pub.source, room.localParticipant.identity);
  const store = useVoiceStore.getState();
  if (pub.source === "screen_share") store.setScreenOn(false);
  if (pub.source === "camera") store.setCameraOn(false);
  reportVoiceState();
}

// Tell the gateway where we are (or that we left). Also called from the
// realtime client after a reconnect, since the server forgot us.
export function reportVoiceState() {
  const { connection, muted, deafened, cameraOn, screenOn } =
    useVoiceStore.getState();
  const connected = connection?.status === "connected";
  sendClientEvent({
    payload: {
      case: "voiceState",
      value: {
        channelId: connected ? connection.channelId : "",
        muted,
        deafened,
        camera: connected && cameraOn,
        screenSharing: connected && screenOn,
      },
    },
  });
}

export async function joinVoice(spaceId: string, channelId: string) {
  const store = useVoiceStore.getState();
  // Already here — unless the last attempt failed, in which case this is
  // a retry.
  const here = store.connection?.channelId === channelId;
  if (here && store.connection?.status !== "error") return;
  // Moving channels: leaving the old call is not leaving voice. The
  // leave clears the old call at once and then waits for LiveKit to let
  // go of it; the new room is claimed in between, so the page it opens
  // has its stage from its first render, as on a fresh join, and never
  // shows the new room's chat as the pane for a moment.
  let left: Promise<void> | undefined;
  if (room) {
    store.setSwitching(true);
    left = leaveVoice();
  }

  // Every join starts quiet: muted, camera off, nothing shared.
  store.setMuted(true);
  store.clearTracks();
  store.setConnection({ spaceId, channelId, status: "connecting" });
  if (left) {
    try {
      await left;
    } catch (err) {
      if (useVoiceStore.getState().connection?.channelId === channelId)
        useVoiceStore.getState().setConnection(null);
      throw err;
    }
    // Hung up, or on to another room, while the old call let go.
    if (useVoiceStore.getState().connection?.channelId !== channelId) return;
  }
  const lk = await livekit();
  const { Room, RoomEvent } = lk;
  if (useVoiceStore.getState().connection?.channelId !== channelId) return;
  // adaptiveStream: a tile only receives the layer it displays; dynacast:
  // a layer nobody displays isn't sent at all. Cameras capture at 1080p
  // with 360p / 180p simulcast layers for the tile strip; a screen share
  // is tuned by its mode (api/screenShareMode.ts).
  // pixelDensity "screen" makes the requested layer follow the tile's
  // real pixels: the default only counts devicePixelRatio above 2, so on
  // a 2x screen a spotlight 960 CSS px wide asked for the half-size
  // layer and stretched it.
  // webAudioMix: remote audio through an AudioContext and a gain node per
  // track, with our chain in front of it (attachAudio). The context is
  // ours so the chain's nodes come from the one the tracks use. LiveKit
  // treats it as its own otherwise: hands it to every remote track as it
  // is created (before any attach), resumes it on startAudio
  // (resumeAudio) and reports whether it is running through
  // AudioPlaybackStatusChanged, so the "Enable audio" chip still works.
  // What goes with owning it: LiveKit's own context came with a listener
  // that resumed it on the next click anywhere on the page; ours has
  // none, and the chip is the one way back. The browser's own state
  // changes are watched below, so a context the system suspends
  // mid-call (a headset pulled, a phone call) brings the chip back too.
  const ctx = new AudioContext({ latencyHint: "interactive" });
  const r = new Room({
    adaptiveStream: { pixelDensity: "screen" },
    dynacast: true,
    webAudioMix: { audioContext: ctx },
    // What LiveKit asks for when it opens a microphone itself: unmuting
    // a call joined without one (setMicrophoneEnabled). The join's own
    // track below carries the same settings, and LiveKit reuses a
    // track's settings when it reopens it (a device switch, a restart).
    audioCaptureDefaults: outgoingMicCapture("off"),
    videoCaptureDefaults: { resolution: CALL_CAMERA },
    publishDefaults: {
      videoSimulcastLayers: [lk.VideoPresets.h360, lk.VideoPresets.h180],
      screenShareEncoding:
        SCREEN_SHARE_MODES.detail.publish.screenShareEncoding,
    },
  });
  // The bar shows from the claim above, and a mute pressed before this
  // point found no room to tell: the microphone below opens muted, so
  // the store says so again as the room becomes the one controls reach.
  useVoiceStore.getState().setMuted(true);
  room = r;
  audioContext = ctx;
  // Development builds warn if the mic goes out otherwise than
  // MIC_PUBLISH says; production builds skip it.
  watchMicSend(r);
  // "Remove background noise" is applied to the mic once it is
  // published: every call opens it with the browser's own noise removal
  // ("off" below) and swaps to the model when that is ready. The swap
  // changes the track that is sent, which the level meter reads.
  watchNoiseRemoval(r, () => void syncMicLevel());
  // A new room plays through the system default; an output chosen in
  // the last call is not carried over, and the cues follow (switchSpeaker).
  setCueOutput("");
  ctx.addEventListener("statechange", () => {
    // Closed on leave: not this room's concern any more.
    if (room === r)
      useVoiceStore.getState().setAudioBlocked(ctx.state !== "running");
  });
  // LiveKit runs its startAudio itself when it opens a mic or a shared
  // screen's audio (its AudioStreamAcquired). Its listener is added at
  // connect, after this one, so it runs second; the rewiring is in
  // startAudio's first synchronous tick, so a microtask lands after it
  // whichever listener went first.
  r.localParticipant.on("audioStreamAcquired", () => {
    queueMicrotask(() => {
      if (room === r) relinkAudio();
    });
  });
  // While the join is in flight, a Disconnected event is part of the
  // failure the join itself reports; only afterwards does it mean we
  // were dropped.
  let joining = true;
  r.on(RoomEvent.TrackSubscribed, (track, pub, participant) =>
    onTrackSubscribed(track, pub, participant, ctx),
  )
    .on(RoomEvent.TrackUnsubscribed, onTrackUnsubscribed)
    .on(RoomEvent.LocalTrackPublished, onLocalPublished)
    .on(RoomEvent.LocalTrackUnpublished, onLocalUnpublished)
    .on(RoomEvent.TrackMuted, onTrackMuted)
    .on(RoomEvent.TrackUnmuted, onTrackUnmuted)
    // The cues come from the room we are in, never from the sidebar's
    // presence feed (docs/architecture/voice.md → Join and leave cues).
    .on(RoomEvent.ParticipantConnected, () => {
      if (room === r) cue("join");
    })
    .on(RoomEvent.ParticipantDisconnected, () => {
      if (room === r) cue("leave");
    })
    // The cues play from a context of their own, so they are pointed at
    // the room's output whenever it changes: our own switch, or LiveKit
    // falling back to another device when the chosen one is unplugged.
    .on(RoomEvent.ActiveDeviceChanged, (kind: MediaDeviceKind, id: string) => {
      if (room === r && kind === "audiooutput") setCueOutput(id);
    })
    .on(RoomEvent.ActiveSpeakersChanged, (speakers: Participant[]) =>
      useVoiceStore.getState().setSpeaking(speakers.map((p) => p.identity)),
    )
    .on(RoomEvent.AudioPlaybackStatusChanged, () =>
      useVoiceStore.getState().setAudioBlocked(!r.canPlaybackAudio),
    )
    .on(RoomEvent.Disconnected, () => {
      // Server-side drop (LiveKit restarted, room closed). A leave we
      // initiated already cleared `room`; a join still in progress
      // reports its own failure.
      if (room !== r || joining) return;
      room = null;
      stopLocalLevel();
      detachAll();
      // Everyone else's leave is still queued from the room emptying;
      // one falling tone says the call ended, ours included.
      cancelCues();
      cue("leave", { connected: true });
      useVoiceStore.getState().setConnection(null);
      reportVoiceState();
    });

  let mic: LocalAudioTrack | null = null;
  try {
    // Open the microphone first, muted, and publish it as soon as
    // signaling is up. LiveKit doesn't finish the connection until the
    // peer connection has a track to carry: a join that publishes
    // nothing sits at "Connecting…" until the first publish (the server
    // logs "participant active" in the same millisecond as it). Muting
    // before publishing means the publication is announced muted and
    // never carries audio until toggleMute() unmutes it. The publish
    // states how the mic is sent (api/voiceSend.ts); LiveKit keeps the
    // options with the publication and republishes with them after a
    // reconnect.
    //
    // This comes before the token because a first-time browser asks the
    // person for permission here, and they can take as long as they
    // like. A token minted first would be spending its lifetime waiting
    // on that; see docs/architecture/voice.md.
    try {
      mic = await lk.createLocalAudioTrack(outgoingMicCapture("off"));
      await mic.mute();
      const track = mic;
      r.on(RoomEvent.SignalConnected, () => {
        r.localParticipant.publishTrack(track, MIC_PUBLISH).catch(() => {});
      });
    } catch {
      // No microphone, or permission refused: listen-only.
      mic = null;
    }
    if (room !== r) {
      mic?.stop();
      return; // left while the prompt was up
    }
    const res = await voiceClient.joinVoiceChannel({ channelId });
    // ICE servers from Stoop (a static TURN or Cloudflare credentials
    // minted for this join) replace LiveKit's own list; an empty list
    // keeps LiveKit's defaults.
    const iceServers: RTCIceServer[] = res.iceServers.map((s) => ({
      urls: s.urls,
      username: s.username || undefined,
      credential: s.credential || undefined,
    }));
    await withTimeout(
      r.connect(signalingUrl(res.livekitUrl), res.livekitToken, {
        rtcConfig: iceServers.length ? { iceServers } : undefined,
      }),
      JOIN_TIMEOUT_MS,
    );
    if (room !== r) {
      mic?.stop();
      return; // left while connecting
    }
    joining = false;
    syncLocalLevel(mic, r.localParticipant.identity);
    useVoiceStore.getState().setConnection({
      spaceId,
      channelId,
      status: "connected",
    });
    useVoiceStore.getState().setAudioBlocked(!r.canPlaybackAudio);
    reportVoiceState();
    // The room got bigger: us. Whoever was already here is in the join
    // response, not announced one by one, so this is the only cue.
    cue("join");
  } catch (err) {
    mic?.stop();
    stopLocalLevel();
    if (room !== r) return;
    room = null;
    joining = false;
    detachAll();
    await r.disconnect().catch(() => {});
    useVoiceStore.getState().setConnection({
      spaceId,
      channelId,
      status: "error",
      error: describeJoinError(err, lk),
    });
  }
}

export async function leaveVoice() {
  const r = room;
  room = null;
  stopLocalLevel();
  detachAll();
  const { connection, switching } = useVoiceStore.getState();
  // Our own leave, unless this is the first half of moving channels,
  // which is one join at the other end and no leave. The connection is
  // cleared before the cue's window closes, so it is told the call was
  // up; anything queued for the room we are leaving is dropped.
  cancelCues();
  if (connection?.status === "connected" && !switching)
    cue("leave", { connected: true });
  useVoiceStore.getState().setConnection(null);
  reportVoiceState();
  await r?.disconnect();
}

// The last change of the microphone's mute on its way to LiveKit: the
// store says muted before the room has been told.
let micSettling: Promise<void> = Promise.resolve();

// Resolves once the call's microphone is as the store says, for whoever
// must not start until a mute has really taken (api/deviceCheck.ts).
export function micSettled(): Promise<void> {
  return micSettling;
}

// Every change is waited for, not only the newest: one that found
// nothing left to do must not hide an earlier one still on its way.
function settling(change: Promise<void>) {
  micSettling = Promise.allSettled([micSettling, change]).then(() => {});
}

export function toggleMute(): Promise<void> {
  const change = applyMute();
  settling(change);
  return change;
}

async function applyMute() {
  const store = useVoiceStore.getState();
  const muted = !store.muted;
  store.setMuted(muted);
  // Unmuting while deafened undeafens too (you can't talk to people you
  // can't hear); deafen implies mute below.
  if (!muted && store.deafened) setDeafenedInternal(false);
  try {
    // The mic was published muted at join, so this unmutes the existing
    // publication; it only opens a device if that publish failed, and
    // then publishes it the way the join would have.
    await room?.localParticipant.setMicrophoneEnabled(
      !muted,
      undefined,
      MIC_PUBLISH,
    );
  } catch {
    // No microphone or permission denied: stay in listen-only.
    useVoiceStore.getState().setMuted(true);
  }
  // Unmuting may have opened a device the join never published.
  await syncMicLevel();
  reportVoiceState();
}

// Requests for a state rather than toggles: a request that arrives
// after the state already changed does nothing. The desktop shell's
// voice actions and push to talk both come through these.
export function mute() {
  if (!useVoiceStore.getState().muted) void toggleMute();
}

export function unmute() {
  if (useVoiceStore.getState().muted) void toggleMute();
}

export function toggleDeafen(): Promise<void> {
  const change = applyDeafen();
  settling(change);
  return change;
}

async function applyDeafen() {
  const store = useVoiceStore.getState();
  const deafened = !store.deafened;
  setDeafenedInternal(deafened);
  if (deafened && !store.muted) {
    store.setMuted(true);
    try {
      await room?.localParticipant.setMicrophoneEnabled(false);
    } catch {
      // Already off, or never opened.
    }
  }
  reportVoiceState();
}

function setDeafenedInternal(deafened: boolean) {
  useVoiceStore.getState().setDeafened(deafened);
  applyPlaybackGain();
}

// After the browser blocked autoplay, resume from a click. startAudio
// rewires every track as it goes (even when the resume itself fails),
// hence the relink.
export async function resumeAudio() {
  try {
    await room?.startAudio();
  } finally {
    relinkAudio();
  }
  useVoiceStore.getState().setAudioBlocked(!(room?.canPlaybackAudio ?? true));
}

export type DeviceKind = "audioinput" | "audiooutput" | "videoinput";

// The devices of a kind. Where the browser has not yet given their
// names it is asked for permission first, unless ask is false: then the
// list comes as the browser has it, and never raises a prompt.
export async function listDevices(
  kind: DeviceKind,
  ask = true,
): Promise<MediaDeviceInfo[]> {
  const { Room } = await livekit();
  return Room.getLocalDevices(kind, ask);
}

// The device the room publishes from (for audiooutput, plays through),
// as LiveKit knows it.
export function activeDevice(kind: DeviceKind): string | undefined {
  return room?.getActiveDevice(kind);
}

// Runs cb whenever the devices on offer or the one in use change: a
// headset plugged in mid-call, or the one in use unplugged, which LiveKit
// answers by falling back to the default. Stops when the returned
// function is called.
export function onDevicesChanged(cb: () => void): () => void {
  const r = room;
  if (!r) return () => {};
  const active = (kind: MediaDeviceKind) => {
    if (kind === "audioinput") syncMicLevel();
    cb();
  };
  r.on("mediaDevicesChanged", cb).on("activeDeviceChanged", active);
  return () => {
    r.off("mediaDevicesChanged", cb);
    r.off("activeDeviceChanged", active);
  };
}

export async function switchMicrophone(deviceId: string) {
  await room?.switchActiveDevice("audioinput", deviceId);
  // The switch swaps the underlying MediaStreamTrack; the meter was
  // reading the old one.
  await syncMicLevel();
}

// Point the local speaking meter at whatever mic we publish now.
async function syncMicLevel() {
  const r = room;
  if (!r) return;
  const { Track } = await livekit();
  const pub = r.localParticipant.getTrackPublication(Track.Source.Microphone);
  if (room !== r) return;
  syncLocalLevel(pub?.audioTrack ?? null, r.localParticipant.identity);
}

// ---- Video ----

// Screen sharing needs getDisplayMedia, which mobile browsers don't have.
export function canShareScreen(): boolean {
  return (
    typeof navigator !== "undefined" &&
    !!navigator.mediaDevices?.getDisplayMedia
  );
}

// Why a camera, a screen share or a microphone could not be opened, in
// words; the clip recorder says it the same way (api/recording.ts).
export function describeMediaError(err: unknown, what: string): string {
  const name = err instanceof Error ? err.name : "";
  if (name === "NotAllowedError") return `${what} permission was refused.`;
  if (name === "NotFoundError") return `No ${what.toLowerCase()} was found.`;
  if (name === "NotReadableError")
    return `The ${what.toLowerCase()} is in use by another app.`;
  return err instanceof Error ? err.message : String(err);
}

export async function toggleCamera() {
  const store = useVoiceStore.getState();
  if (!room) return;
  const on = !store.cameraOn;
  store.setVideoError(null);
  try {
    await room.localParticipant.setCameraEnabled(on);
    useVoiceStore.getState().setCameraOn(on);
  } catch (err) {
    useVoiceStore.getState().setCameraOn(false);
    useVoiceStore.getState().setVideoError(describeMediaError(err, "Camera"));
  }
  reportVoiceState();
}

// What a shared screen's own audio is captured with. restrictOwnAudio is
// the one that matters: without it the capture includes our own output,
// so sharing inside a call publishes the call back into itself. The rest
// turn off processing meant for a microphone, not for whatever is
// playing. LiveKit passes these through to getDisplayMedia untouched; a
// screen recording asks with the same ones (api/screenRecorder.ts).
export const SCREEN_AUDIO = {
  restrictOwnAudio: true,
  echoCancellation: false,
  noiseSuppression: false,
  autoGainControl: false,
  channelCount: 2,
};

export async function toggleScreenShare() {
  const store = useVoiceStore.getState();
  const r = room;
  if (!r) return;
  const on = !store.screenOn;
  store.setVideoError(null);
  try {
    if (on && shellPicksShareMode()) await shareFromPicker(r);
    else {
      // A browser, or a desktop app whose picker does not choose: Detail.
      const { capture, publish } = SCREEN_SHARE_MODES.detail;
      await r.localParticipant.setScreenShareEnabled(
        on,
        { audio: SCREEN_AUDIO, ...capture },
        publish,
      );
    }
    useVoiceStore.getState().setScreenOn(on);
  } catch (err) {
    // Dismissing the picker is a NotAllowedError: not an error to show.
    useVoiceStore.getState().setScreenOn(false);
    if (!(err instanceof Error && err.name === "NotAllowedError")) {
      useVoiceStore
        .getState()
        .setVideoError(describeMediaError(err, "Screen share"));
    }
  }
  reportVoiceState();
}

// The desktop app's picker chooses the mode and says which only once the
// capture has started, so the capture is made at a ceiling that covers
// both modes and the video is brought down to the one chosen before it
// is published. The tracks are the ones setScreenShareEnabled would
// publish, by the same sources, so stopping goes through it as ever.
async function shareFromPicker(r: Room) {
  const tracks = await r.localParticipant.createScreenTracks({
    audio: SCREEN_AUDIO,
    resolution: SCREEN_SHARE_CEILING,
  });
  try {
    const mode = await shellShareMode();
    const { capture, publish } = SCREEN_SHARE_MODES[mode];
    for (const track of tracks) {
      if (track.kind !== "video") continue;
      track.mediaStreamTrack.contentHint = capture.contentHint;
      await track.mediaStreamTrack.applyConstraints(
        screenShareConstraints(mode),
      );
    }
    await Promise.all(
      tracks.map((track) => r.localParticipant.publishTrack(track, publish)),
    );
  } catch (err) {
    for (const track of tracks) track.stop();
    throw err;
  }
}

export async function switchCamera(deviceId: string) {
  await room?.switchActiveDevice("videoinput", deviceId);
}

// ---- Output ----

// Whether the call's output can be chosen here. Remote audio is mixed
// through our AudioContext (webAudioMix), so the output is that
// context's sink: Chromium has AudioContext.setSinkId, Safari and
// Firefox do not, and there LiveKit's switch throws.
export function canChooseOutput(): boolean {
  return (
    typeof AudioContext === "function" && "setSinkId" in AudioContext.prototype
  );
}

// Moves the call's audio to another output. LiveKit sets the sink of
// the room's context (and of the muted track elements); the cues follow
// through the ActiveDeviceChanged it emits (joinVoice).
export async function switchSpeaker(deviceId: string) {
  await room?.switchActiveDevice("audiooutput", deviceId);
}
