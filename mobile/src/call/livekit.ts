import {
  AndroidAudioTypePresets,
  type AudioConfiguration,
  AudioSession,
  setupIOSAudioManagement,
} from "@livekit/react-native";
import {
  createLocalAudioTrack,
  createLocalVideoTrack,
  DisconnectReason,
  type LocalAudioTrack,
  type LocalParticipant,
  type LocalTrackPublication,
  type LocalVideoTrack,
  type Participant,
  type RemoteParticipant,
  type RemoteTrackPublication,
  Room,
  RoomEvent,
  Track,
  VideoPresets,
} from "livekit-client";
import { Platform } from "react-native";
import { voiceClient } from "../api/clients";
import { sessionToken } from "../api/servers";
import { audioRoute } from "../../modules/stoop-audio-route";
import type { CallRoom, Connection, ConnectionEvents } from "./call";
import { androidName, androidOutput, androidOutputs, type OutputKind, ownOutput } from "./output";
import { drawn, type Facing, otherFacing, pictures } from "./video";

// The LiveKit side of a call, as web's (web/src/api/voice.ts): a token
// from JoinVoiceChannel, signalling at the server's own /livekit, the
// ICE servers it names, and the microphone published as signalling comes
// up. A connection that goes down is LiveKit's to bring back, with its
// own retries and none here: the room says when it starts trying (the
// whole connection, or signalling only), when it is back, and, having
// given up, that it is disconnected and why. What the call is and does
// with this is call.ts.
//
// The room says whose cameras and shared screens there are to draw
// (video.ts), and CallPicture.tsx draws one.
// A video track is subscribed to as it is published, but LiveKit's
// server sends it only while a view on this phone draws it, in the
// layer that view's size needs. So a picture nobody is looking at (the
// room's screen left or covered, its Chat showing, a shared screen
// behind its owner's tile) costs no bandwidth and no decoding.
//
// The size is LiveKit's adaptive stream, as web's room runs: its view
// reports how big it is drawn. Whether a track is sent at all is the
// app's to say (pictureTrack below): adaptive stream stops a track when
// its last view goes, but one that has had no view yet keeps coming, in
// its smallest layer (seen on a Pixel with @livekit/react-native 3.1.0:
// a camera turned on while Chat showed was received and decoded at
// 320x180 for as long as it stayed undrawn).
//
// The phone sends its own camera when asked (setCamera), and nothing
// else: published when it is turned on and unpublished when it is
// turned off, so the camera is let go and each time starts on the front
// one, where web keeps a muted publication. It is captured at 720p
// (CAPTURE below says why not web's 1080p) and sent in three layers,
// the two small ones web's own (360p and 180p), with dynacast, so a
// layer nobody draws is not encoded or sent. Its picture is among the
// pictures like anyone's, marked as this phone's own and drawn from the
// camera itself, not from the room. Switching cameras restarts the
// track's capture under the same publication.

// What the camera is captured at: 720p, where web captures 1080p. A
// phone's picture is mostly drawn in a tile, encoding 1080p in three
// layers costs a phone heat and battery for a call's length, and its
// uplink is as often mobile data as a home's.
const CAPTURE = VideoPresets.h720.resolution;

// What a camera is asked for by the way it faces.
const capture = (facing: Facing) =>
  ({ facingMode: facing === "front" ? "user" : "environment", resolution: CAPTURE }) as const;

// What CallPicture hands LiveKit's view for one picture: the track's
// publication and whose it is. A Picture's `track` (video.ts) is one of
// these.
export type PictureTrack = {
  participant: RemoteParticipant | LocalParticipant;
  publication: RemoteTrackPublication | LocalTrackPublication;
  source: Track.Source;
  // Says a view draws the picture, and returns the way to say it has
  // stopped. Someone else's track is sent while at least one does; this
  // phone's own is not received, so nothing follows from drawing it.
  draw: () => () => void;
  // Where the track came among those of this connection, counting up
  // (video.ts lists pictures by it).
  order: number;
};

// A publication's picture track and its place, as video.ts reads them.
const pictureOrder = (track: PictureTrack | undefined) => ({ track, order: track?.order });

// What drawing this phone's own picture asks of the room: nothing.
const drawOwn = () => () => {};

// LiveKit's reasons for a disconnect that are the server taking this
// account out of the room: removed from it, the room deleted, or this
// account joining it on another device. Any other, or none, is the
// connection lost (call.ts onDropped).
const REMOVED = [
  DisconnectReason.PARTICIPANT_REMOVED,
  DisconnectReason.ROOM_DELETED,
  DisconnectReason.DUPLICATE_IDENTITY,
];

// As web's: a join that neither lands nor fails by then has failed.
const JOIN_TIMEOUT_MS = 30_000;

// Where sound goes as a call starts (mobile/README.md → Voice).
// Android: the first of these that is there, so the loudspeaker unless
// a headset is, in call mode; the app then chooses by the same order
// itself (routeAndroid). iOS: the loudspeaker rather than the earpiece
// when nothing else is connected.
const AUDIO: AudioConfiguration = {
  android: {
    preferredOutputList: ["bluetooth", "headset", "speaker", "earpiece"],
    audioTypeOptions: AndroidAudioTypePresets.communication,
  },
  ios: { defaultOutput: "speaker" },
};

// The response's address is a path on the server's origin; ws follows
// http and wss follows https.
function signalingUrl(origin: string, urlOrPath: string): string {
  if (/^wss?:\/\//.test(urlOrPath)) return urlOrPath;
  return `${origin.replace(/^http/, "ws")}${urlOrPath}`;
}

function withTimeout<Value>(work: Promise<Value>, ms: number): Promise<Value> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timed out")), ms);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

// How long after the phone says its outputs changed they are read a
// second time (routeChanged).
const READ_AGAIN_MS = 500;

export function openConnection(origin: string, room: CallRoom, events: ConnectionEvents): Connection {
  // Two peer connections, one to send on and one to receive on, which
  // is LiveKit's older way and not its default. On its newer single
  // connection, with @livekit/react-native 3.1.0 on Android, a track
  // published by someone who was already in the room when this phone
  // joined never arrived: a screen shared, or a camera turned on for the
  // first time, a few seconds after the join was neither seen nor (its
  // sound) heard, while the same on two connections arrives.
  //
  // Adaptive stream is for what is received and dynacast for what is
  // sent (the camera), as web's room runs both.
  const lk = new Room({
    adaptiveStream: true,
    dynacast: true,
    singlePeerConnection: false,
    videoCaptureDefaults: capture("front"),
    publishDefaults: { videoSimulcastLayers: [VideoPresets.h360, VideoPresets.h180] },
  });
  let closed = false;
  // Whether the join has landed: only then is a disconnect a drop.
  let live = false;
  let audioStarted = false;
  let mic: LocalAudioTrack | undefined;
  // The camera's track while the camera is on, and the camera it comes
  // from.
  let cam: LocalVideoTrack | undefined;
  let facing: Facing = "front";
  // Android: the phone's own output chosen last, which has the sound
  // again when a headset goes: the loudspeaker until the earpiece is
  // picked.
  let own: OutputKind = "speaker";
  // Android: the outputs as last read and the one the sound is on.
  // LiveKit says neither and keeps the sound on whatever was chosen
  // last, whatever connects later, so the app chooses every time: at the
  // first reading, when a headset appears or goes (androidOutput), and
  // at a pick from the list. `told` is what LiveKit was told last.
  let outputs: OutputKind[] = [];
  let output: OutputKind = "speaker";
  let told: OutputKind | undefined;
  // LiveKit says nothing of where the sound goes or of a headset coming
  // or going, on either phone, so our own module does
  // (modules/stoop-audio-route): listened to from the join landing until
  // the connection closes.
  let stopListening: (() => void) | undefined;

  // Android: reads the outputs, says them and where the sound belongs
  // among them, and puts it there.
  const routeAndroid = async () => {
    const now = androidOutputs(await AudioSession.getAudioOutputs());
    if (closed) return;
    output = androidOutput(now, { outputs, output, own });
    outputs = now;
    events.onOutput({ kind: output, name: "" }, outputs);
    const name = androidName(output);
    if (told === output || !name) return;
    const target = output;
    told = target;
    try {
      await AudioSession.selectAudioOutput(name);
    } catch (err) {
      // LiveKit didn't take it: the next reading tells it again, unless
      // it has been told something else since.
      if (told === target) told = undefined;
      throw err;
    }
  };

  // iOS moves the sound itself, to headphones and back and wherever the
  // system's picker says; this says where it is now. The picker has one
  // entry for the phone itself, the loudspeaker, so there is nothing of
  // the app's to choose or put back.
  const routeIos = () => {
    const [now] = audioRoute?.outputs() ?? [];
    if (now) events.onOutput(now, []);
  };

  // The outputs are read as the call goes live and again each time the
  // phone says they changed. On Android, until that reading after the
  // output the sound was on goes, the sound is where LiveKit's own order
  // puts it: a headset still there, else the loudspeaker.
  const readRoute = () => {
    if (closed) return;
    if (Platform.OS === "android") void routeAndroid().catch(() => {});
    else if (Platform.OS === "ios") routeIos();
  };

  // A change is read at once and once more a moment later: on Android
  // the list read is LiveKit's own, kept from the same news, and nothing
  // promises it has heard by the first reading.
  let again: ReturnType<typeof setTimeout> | undefined;
  const routeChanged = () => {
    readRoute();
    clearTimeout(again);
    again = setTimeout(readRoute, READ_AGAIN_MS);
  };

  // One PictureTrack per subscribed track, the same object each time the
  // pictures are said, so the call can tell a track replaced from one
  // that stayed (video.ts samePictures) and a tile keeps its view.
  //
  // A track is first seen here as it is subscribed to, and is turned off
  // at once: the server sends it from when its first view draws it until
  // its last one stops (video.ts drawn). Turning a publication on or off
  // by hand takes that over from adaptive stream for good, which still
  // picks the layer.
  const pictureTracks = new WeakMap<object, PictureTrack>();
  let pictureCount = 0;
  const pictureTrack = (participant: RemoteParticipant, publication: RemoteTrackPublication) => {
    const track = publication.track;
    if (publication.kind !== Track.Kind.Video || !track) return undefined;
    let known = pictureTracks.get(track);
    if (!known) {
      publication.setEnabled(false);
      known = {
        participant,
        publication,
        source: publication.source,
        draw: drawn((sent) => publication.setEnabled(sent)),
        order: ++pictureCount,
      };
      pictureTracks.set(track, known);
    }
    return known;
  };

  // The same for this phone's own camera, which has nothing to turn on
  // or off: it is sent to the room whoever draws it here. The track
  // stays the same object when the camera is switched. It stays the
  // same too when LiveKit publishes it over again after a connection it
  // had to start afresh, under a new publication and with the old one
  // emptied: that is another PictureTrack, in the same place, so the
  // view is handed the publication that holds the track.
  const ownPictureTrack = (publication: LocalTrackPublication) => {
    const track = publication.track;
    if (publication.kind !== Track.Kind.Video || !track) return undefined;
    let known = pictureTracks.get(track);
    if (known?.publication !== publication) {
      known = {
        participant: lk.localParticipant,
        publication,
        source: publication.source,
        draw: drawOwn,
        order: known?.order ?? ++pictureCount,
      };
      pictureTracks.set(track, known);
    }
    return known;
  };

  // Says the pictures over again from what the room holds now, rather
  // than following each event's own news: whatever order they come in,
  // the list is the room's. `gone` is a track LiveKit has just said this
  // phone is unsubscribed from: it says so while the publication still
  // holds the track, and takes it away after, so that one is left out
  // here.
  const sayPictures = (gone?: object) => {
    if (closed) return;
    const me = lk.localParticipant;
    events.onPictures(
      pictures([
        ...[...lk.remoteParticipants.values()].map((participant) => ({
          identity: participant.identity,
          publications: [...participant.trackPublications.values()].map((publication) => ({
            kind: publication.kind,
            source: publication.source,
            isMuted: publication.isMuted,
            dimensions: publication.dimensions,
            ...pictureOrder(publication.track === gone ? undefined : pictureTrack(participant, publication)),
          })),
        })),
        {
          identity: me.identity,
          own: { facing },
          publications: [...me.trackPublications.values()].map((publication) => ({
            kind: publication.kind,
            source: publication.source,
            isMuted: publication.isMuted,
            dimensions: publication.dimensions,
            // A camera being turned off is still published until the
            // room has heard: it is no picture from the moment it stops.
            ...pictureOrder(publication.track === cam ? ownPictureTrack(publication) : undefined),
          })),
        },
      ]),
    );
  };

  // Turns the camera off: stopped first, so the phone lets it go at
  // once whatever the connection is doing, then taken out of the room.
  const stopCamera = async () => {
    const track = cam;
    if (!track) return;
    cam = undefined;
    track.stop();
    sayPictures();
    await lk.localParticipant.unpublishTrack(track, true);
    dropStrays();
  };

  // Takes out of the room, and stops, any video of this phone's that is
  // not the camera it has on. LiveKit publishes its tracks over again
  // after a connection it had to start afresh, opening the camera again
  // as it does: one turned off in the middle of that would come back,
  // sent to the room with the app saying it is off.
  const dropStrays = () => {
    for (const publication of lk.localParticipant.trackPublications.values()) {
      const track = publication.track;
      if (publication.kind !== Track.Kind.Video || !track || track === cam) continue;
      track.stop();
      void lk.localParticipant.unpublishTrack(track, true).catch(() => {});
    }
  };

  lk.on(RoomEvent.ActiveSpeakersChanged, (speakers: Participant[]) =>
    events.onSpeaking(speakers.map((speaker) => speaker.identity)),
  )
    .on(RoomEvent.Reconnecting, () => {
      if (live && !closed) events.onReconnecting();
    })
    .on(RoomEvent.SignalReconnecting, () => {
      if (live && !closed) events.onReconnecting();
    })
    // LiveKit says who is speaking again before it says it is back,
    // which the call doesn't hear while reconnecting: so it is said
    // once more here, for whoever kept talking to wear their ring.
    .on(RoomEvent.Reconnected, () => {
      if (!live || closed) return;
      events.onReconnected();
      events.onSpeaking(lk.activeSpeakers.map((speaker) => speaker.identity));
      sayPictures();
    })
    // Someone leaving unsubscribes from their tracks first, so that is
    // here too. A track unpublished with its owner still in the room (a
    // shared screen stopped) is said twice: unsubscribed, then gone from
    // the room.
    .on(RoomEvent.TrackSubscribed, () => sayPictures())
    .on(RoomEvent.TrackUnsubscribed, (track) => sayPictures(track))
    .on(RoomEvent.TrackUnpublished, () => sayPictures())
    .on(RoomEvent.TrackMuted, () => sayPictures())
    .on(RoomEvent.TrackUnmuted, () => sayPictures())
    .on(RoomEvent.LocalTrackPublished, () => {
      dropStrays();
      sayPictures();
    })
    .on(RoomEvent.LocalTrackUnpublished, () => sayPictures())
    .on(RoomEvent.Disconnected, (reason?: DisconnectReason) => {
      if (live && !closed) events.onDropped(reason !== undefined && REMOVED.includes(reason) ? "removed" : "lost");
    });

  const stopIfClosed = () => {
    if (closed) throw new Error("closed");
  };

  const connect = async () => {
    const session = await sessionToken(room.serverId);
    if (!session) throw new Error("signed out");
    stopIfClosed();
    const joined = await voiceClient(origin, session).joinVoiceChannel({ channelId: room.channelId });
    stopIfClosed();
    await AudioSession.configureAudio(AUDIO);
    // LiveKit sets iOS's audio session from this policy whenever its
    // audio engine changes: the loudspeaker as the phone's own output.
    if (Platform.OS === "ios") setupIOSAudioManagement(true);
    stopIfClosed();
    audioStarted = true;
    await AudioSession.startAudioSession();
    stopIfClosed();
    // A call starts muted (call.ts), so the microphone's track is muted
    // before it is published, as web's is: it is announced muted and
    // carries no sound until it is unmuted. The connection isn't up
    // until it has a track to carry, so it is published as soon as
    // signalling is.
    const track = await createLocalAudioTrack();
    mic = track;
    // Closed meanwhile: close() had no track to stop yet.
    if (closed) track.stop();
    stopIfClosed();
    await track.mute();
    stopIfClosed();
    let published: Promise<unknown> = Promise.resolve();
    lk.once(RoomEvent.SignalConnected, () => {
      published = lk.localParticipant.publishTrack(track);
      published.catch(() => {});
    });
    // The server's list replaces LiveKit's own; an empty one keeps it.
    const iceServers = joined.iceServers.map((server) => ({
      urls: server.urls,
      username: server.username || undefined,
      credential: server.credential || undefined,
    }));
    await lk.connect(signalingUrl(origin, joined.livekitUrl), joined.livekitToken, {
      rtcConfig: iceServers.length ? { iceServers } : undefined,
    });
    await published;
    stopIfClosed();
    live = true;
    stopListening = audioRoute?.onChange(routeChanged);
    readRoute();
  };

  return {
    ready: withTimeout(connect(), JOIN_TIMEOUT_MS),
    // The token names the participant by user ID (voice.md → Tokens).
    userId: () => lk.localParticipant.identity,
    setMuted: async (muted) => {
      await lk.localParticipant.setMicrophoneEnabled(!muted);
    },
    setCamera: async (on) => {
      if (!on) {
        await stopCamera();
        return;
      }
      if (closed) throw new Error("closed");
      if (cam) return;
      const track = await createLocalVideoTrack(capture("front"));
      // Closed meanwhile: close() had no track to stop yet.
      if (closed) track.stop();
      stopIfClosed();
      cam = track;
      facing = "front";
      try {
        await lk.localParticipant.publishTrack(track);
      } catch (err) {
        if (cam === track) cam = undefined;
        track.stop();
        throw err;
      }
      stopIfClosed();
      sayPictures();
    },
    flipCamera: async () => {
      const track = cam;
      if (closed || !track) throw new Error("no camera");
      const next = otherFacing(facing);
      // LiveKit lets go of the camera in use before it opens the other,
      // under the same publication, so nothing is unpublished. A phone
      // without the other camera, or one that won't open, gets the one
      // it had back.
      let failed = false;
      try {
        await track.restartTrack(capture(next));
      } catch {
        failed = true;
      }
      // Closed or turned off meanwhile, which stopped the track before
      // the restart opened a camera again.
      if (closed || cam !== track) {
        track.stop();
        throw new Error("no camera");
      }
      if (!failed) {
        facing = next;
        sayPictures();
        return;
      }
      try {
        await track.restartTrack(capture(facing));
      } catch (err) {
        await stopCamera().catch(() => {});
        throw err;
      }
      if (closed || cam !== track) {
        track.stop();
        throw new Error("no camera");
      }
    },
    // Android only: iOS has no output the app can choose, and rejects.
    // Rejects too for an output that has gone since the list was read.
    // What is chosen is written down before LiveKit is told, so a
    // reading of the outputs that runs meanwhile (routeAndroid) starts
    // from it: a headset it finds arriving is chosen after this, and
    // LiveKit ends where the app says the sound is.
    chooseOutput: async (kind) => {
      const name = androidName(kind);
      if (Platform.OS !== "android" || !name || !outputs.includes(kind)) throw new Error("no such output");
      const was = { output, own };
      output = kind;
      told = kind;
      if (ownOutput(kind)) own = kind;
      events.onOutput({ kind, name: "" }, outputs);
      try {
        await AudioSession.selectAudioOutput(name);
      } catch (err) {
        // LiveKit didn't take it. Unless the sound has been put elsewhere
        // since, it is where it was, and LiveKit is told at the next
        // reading.
        if (!closed && output === kind) {
          ({ output, own } = was);
          told = undefined;
          events.onOutput({ kind: output, name: "" }, outputs);
        }
        throw err;
      }
    },
    // iOS only: our own module presents the system's picker
    // (modules/stoop-audio-route showPicker says why not LiveKit's).
    // What is picked there comes back as a route change.
    showOutputPicker: () => {
      if (Platform.OS === "ios") void audioRoute?.showPicker();
    },
    close: async () => {
      if (closed) return;
      closed = true;
      stopListening?.();
      clearTimeout(again);
      // The camera is let go before anything is waited for, and once
      // more after: LiveKit, publishing its tracks over again after a
      // reconnect, may have been about to open it again.
      const camera = cam;
      cam = undefined;
      camera?.stop();
      await lk.disconnect().catch(() => {});
      camera?.stop();
      // Disconnecting stops a published track; one not yet published is
      // stopped here, or the microphone would stay open.
      mic?.stop();
      if (audioStarted) await AudioSession.stopAudioSession().catch(() => {});
    },
  };
}
