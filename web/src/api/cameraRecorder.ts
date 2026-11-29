import {
  CLIP_BITS_PER_SECOND,
  clipExtension,
  clipFileName,
} from "../core/clips";
import { loudness, rmsOf } from "./micLevel";
import {
  canRecordVoice,
  openInput,
  openMicrophone,
  type Recorded,
  recorderFormat,
  stopTracks,
} from "./recorder";

// Records a camera clip: the camera's picture with the microphone's
// sound, as H.264 and AAC in MP4, and nothing else; a browser that
// cannot write that records no camera clips. It is opened before it
// records, so that the picture can be looked at and the devices changed
// first. The microphone runs through an AudioContext as a voice clip's
// does (api/recorder.ts): source → analyser for the level, → a
// one-channel destination whose track is recorded beside the camera's.
// One opening makes at most one clip: when the recording ends, however
// it ends, the camera and the microphone are let go.

export type CameraTick = {
  // The microphone's level, 0..1.
  level: number;
  // Time recorded so far; absent before the recording starts.
  elapsedMs?: number;
};

export type CameraOptions = {
  // The saved devices; the default ones when they are gone or not given.
  cameraId?: string;
  microphoneId?: string;
  // Aborted when the opening is no longer wanted: a device already open
  // is let go at once, and no other is asked for.
  signal?: AbortSignal;
  // Every CAMERA_TICK_MS while open.
  onTick: (tick: CameraTick) => void;
};

export interface CameraRecorder {
  // The camera's picture, to show while it is open.
  preview(): MediaStream;
  // The devices in use, as the browser names them.
  cameraId(): string | undefined;
  microphoneId(): string | undefined;
  // Swap a device before the recording starts. Each rejects, keeping
  // the old one, when the new one cannot be opened.
  switchCamera(deviceId: string): Promise<void>;
  switchMicrophone(deviceId: string): Promise<void>;
  // Starts recording; it stops itself at limitMs, keeping what it has.
  start(limitMs: number): void;
  // Ends the recording and keeps it.
  stop(): void;
  // Lets the devices go, and throws away a recording under way.
  close(): void;
  // Settles once, when the devices are let go: the clip for a stop, the
  // limit or a device lost while recording; null for a close, a device
  // lost before the recording started, or a recording that came to
  // nothing.
  finished: Promise<Recorded | null>;
}

export const CAMERA_TICK_MS = 100;

// 720p at 30 frames a second where the camera has it, and never more:
// the H.264 level the clip is recorded at holds no bigger picture.
const PICTURE: MediaTrackConstraints = {
  width: { ideal: 1280, max: 1280 },
  height: { ideal: 720, max: 720 },
  frameRate: { ideal: 30, max: 30 },
};

// How long a kept recording waits for the recorder's last bytes.
const COLLECT_MS = 2000;

// Which device could not be opened, with the browser's own error.
export class InputError extends Error {
  constructor(
    readonly what: "Camera" | "Microphone",
    readonly reason: unknown,
  ) {
    super(`${what} could not be opened`);
  }
}

export function canRecordCamera(): boolean {
  return canRecordVoice() && recorderFormat("camera") !== null;
}

function openCamera(
  deviceId: string | undefined,
  orDefault: boolean,
): Promise<MediaStream> {
  return openInput("video", PICTURE, deviceId, orDefault);
}

// Asks for the camera, then the microphone, and holds them open. Rejects
// with an InputError when one is refused, missing or busy, and with the
// signal's reason when it was aborted on the way.
export async function openCameraRecorder(
  options: CameraOptions,
): Promise<CameraRecorder> {
  const format = recorderFormat("camera");
  if (!format || format === "wav") {
    throw new Error("This browser cannot record a camera clip.");
  }
  // Made before the devices are asked for, while the press that opened
  // this still counts (api/recorder.ts says why).
  const context = new AudioContext();
  const { signal } = options;
  let picture: MediaStream;
  let sound: MediaStream;
  // The camera, while the microphone is still being asked for: the
  // browser's question can stay unanswered for as long as it likes.
  let held: MediaStream | null = null;
  const onAbort = () => {
    if (held) stopTracks(held);
  };
  signal?.addEventListener("abort", onAbort);
  try {
    picture = await openCamera(options.cameraId, true).catch((err) => {
      throw new InputError("Camera", err);
    });
    held = picture;
    try {
      signal?.throwIfAborted();
      sound = await openMicrophone(options.microphoneId, true).catch((err) => {
        throw new InputError("Microphone", err);
      });
      if (signal?.aborted) {
        stopTracks(sound);
        signal.throwIfAborted();
      }
    } catch (err) {
      stopTracks(picture);
      throw err;
    }
  } catch (err) {
    context.close().catch(() => {});
    throw err;
  } finally {
    signal?.removeEventListener("abort", onAbort);
  }
  let source: MediaStreamAudioSourceNode;
  let mixed: MediaStreamAudioDestinationNode;
  let analyser: AnalyserNode;
  try {
    analyser = context.createAnalyser();
    analyser.fftSize = 2048;
    // One channel, as a voice clip has, for the same encoder.
    mixed = new MediaStreamAudioDestinationNode(context, {
      channelCount: 1,
      channelCountMode: "explicit",
    });
    source = context.createMediaStreamSource(sound);
    source.connect(analyser);
    source.connect(mixed);
  } catch (err) {
    stopTracks(picture);
    stopTracks(sound);
    context.close().catch(() => {});
    throw err;
  }
  context.resume().catch(() => {});

  const samples = new Float32Array(analyser.fftSize);
  // The recording, once started.
  let take: {
    recorder: MediaRecorder;
    parts: Blob[];
    // Settles when the recorder has handed over its last bytes.
    stopped: Promise<void>;
    startedAt: number;
    startedOn: Date;
    limitMs: number;
  } | null = null;
  let closed = false;
  let settle: (recorded: Recorded | null) => void = () => {};
  const finished = new Promise<Recorded | null>((resolve) => {
    settle = resolve;
  });

  const tracks = () => [...picture.getTracks(), ...sound.getTracks()];
  const unwatch = () => {
    for (const track of tracks()) {
      track.removeEventListener("ended", onDeviceLost);
    }
  };
  const watch = () => {
    for (const track of tracks()) {
      track.addEventListener("ended", onDeviceLost);
    }
  };

  // Ends it all. The recorder is told to stop and the devices are let
  // go at once, whatever happens next; a recording to keep is then put
  // together from what the recorder hands over. A recorder that failed
  // has stopped already and hands over what it had.
  const end = async (keep: boolean) => {
    if (closed) return;
    closed = true;
    clearInterval(timer);
    unwatch();
    const running = take;
    const elapsedMs = running ? performance.now() - running.startedAt : 0;
    try {
      if (running && running.recorder.state !== "inactive") {
        running.recorder.stop();
      }
    } catch {
      // Stopped already.
    }
    stopTracks(picture);
    stopTracks(sound);
    source.disconnect();
    context.close().catch(() => {});
    let recorded: Recorded | null = null;
    if (running && keep) {
      await Promise.race([
        running.stopped,
        new Promise<void>((resolve) => setTimeout(resolve, COLLECT_MS)),
      ]);
      const blob = new Blob(running.parts, { type: "video/mp4" });
      if (blob.size > 0 && elapsedMs > 0) {
        const name = clipFileName(
          "camera",
          running.startedOn,
          clipExtension("camera", format),
        );
        recorded = {
          file: new File([blob], name, { type: blob.type }),
          durationMs: Math.max(1, Math.round(elapsedMs)),
        };
      }
    }
    settle(recorded);
  };

  // A device was unplugged: keep what was recorded, if anything was.
  function onDeviceLost() {
    end(true);
  }
  watch();

  const timer = setInterval(() => {
    analyser.getFloatTimeDomainData(samples);
    const level = loudness(rmsOf(samples));
    if (!take) {
      options.onTick({ level });
      return;
    }
    const elapsedMs = performance.now() - take.startedAt;
    options.onTick({ level, elapsedMs });
    if (elapsedMs >= take.limitMs) end(true);
  }, CAMERA_TICK_MS);

  // One switch at a time, in the order asked.
  let switching: Promise<void> = Promise.resolve();
  const queued = (change: () => Promise<void>) => {
    const result = switching.then(change);
    switching = result.catch(() => {});
    return result;
  };
  // A device opened for a switch that came too late is let go again.
  const tooLate = (next: MediaStream) => {
    if (!closed && !take) return false;
    stopTracks(next);
    return true;
  };

  return {
    preview: () => picture,
    cameraId: () => picture.getVideoTracks()[0]?.getSettings().deviceId,
    microphoneId: () => sound.getAudioTracks()[0]?.getSettings().deviceId,
    switchCamera: (deviceId) =>
      queued(async () => {
        if (closed || take) return;
        const next = await openCamera(deviceId, false);
        if (tooLate(next)) return;
        unwatch();
        stopTracks(picture);
        picture = next;
        watch();
      }),
    switchMicrophone: (deviceId) =>
      queued(async () => {
        if (closed || take) return;
        const next = await openMicrophone(deviceId, false);
        if (tooLate(next)) return;
        let nextSource: MediaStreamAudioSourceNode | null = null;
        try {
          nextSource = context.createMediaStreamSource(next);
          nextSource.connect(analyser);
          nextSource.connect(mixed);
        } catch (err) {
          nextSource?.disconnect();
          stopTracks(next);
          throw err;
        }
        unwatch();
        source.disconnect();
        stopTracks(sound);
        sound = next;
        source = nextSource;
        watch();
      }),
    start: (limitMs) => {
      if (closed || take) return;
      // The press that starts it wakes a context that opened asleep.
      context.resume().catch(() => {});
      const recorder = new MediaRecorder(
        new MediaStream([
          ...picture.getVideoTracks(),
          ...mixed.stream.getAudioTracks(),
        ]),
        {
          mimeType: format.mimeType,
          videoBitsPerSecond: CLIP_BITS_PER_SECOND.camera,
          audioBitsPerSecond: CLIP_BITS_PER_SECOND.voice,
        },
      );
      const parts: Blob[] = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) parts.push(event.data);
      };
      const stopped = new Promise<void>((resolve) => {
        recorder.onstop = () => resolve();
      });
      // The encoder gave up: keep what it wrote, which arrives before
      // its stop.
      recorder.onerror = () => {
        end(true);
      };
      // No timeslice: one blob at the stop, whose header then holds the
      // clip's real length.
      recorder.start();
      take = {
        recorder,
        parts,
        stopped,
        startedAt: performance.now(),
        startedOn: new Date(),
        limitMs,
      };
    },
    stop: () => {
      if (take) end(true);
    },
    close: () => {
      end(false);
    },
    finished,
  };
}
