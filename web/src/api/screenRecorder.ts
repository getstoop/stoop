import {
  CLIP_BITS_PER_SECOND,
  clipExtension,
  clipFileName,
} from "../core/clips";
import { InputError } from "./cameraRecorder";
import {
  canRecordVoice,
  openMicrophone,
  type Recorded,
  recorderFormat,
  stopTracks,
} from "./recorder";
import {
  createRecorderMix,
  type MixInput,
  type RecorderMix,
} from "./recorderMix";
import { screenRefusal } from "./screenRefusal";
import { canShareScreen, SCREEN_AUDIO } from "./voice";

// Records the screen, a window or a tab, as H.264 and AAC in MP4, and
// nothing else; a browser that cannot write that, or cannot share a
// screen, records none. The browser (or the desktop shell) asks what to
// share, and the recording starts the moment something is picked. Its
// sound is one mix (api/recorderMix.ts): what the shared thing plays,
// where the browser hands that over, and the microphone, which is asked
// for after the recording has started and joins when it is given. A
// microphone refused, missing or unplugged leaves the recording running
// without it. Every way it ends lets the screen, its sound and the
// microphone go.

export type ScreenOptions = {
  // The saved microphone; the default one when it is gone or not given.
  microphoneId?: string;
  // The recording stops itself here, keeping what it has.
  limitMs: number;
  // Every SCREEN_TICK_MS while recording: the time so far.
  onTick: (elapsedMs: number) => void;
  // The microphone joined the recording (true), or was lost (false).
  onMicrophone: (open: boolean) => void;
};

export interface ScreenRecorder {
  // Silences the microphone in the recording, or lets it through again.
  // Kept for a microphone that has not joined yet.
  setMicrophoneMuted(muted: boolean): void;
  // Ends the recording and keeps it.
  stop(): void;
  // Ends the recording and throws it away.
  discard(): void;
  // Settles once, when everything is let go: the clip for a stop, the
  // limit, the browser's own "Stop sharing" or an encoder that gave up
  // with something written; null for a discard or a recording that came
  // to nothing.
  finished: Promise<Recorded | null>;
}

export const SCREEN_TICK_MS = 250;

// 1080p at 15 frames a second, and never more: the H.264 level the clip
// is recorded at holds no bigger picture. A bigger screen is scaled down
// by the browser.
const PICTURE: MediaTrackConstraints = {
  width: { ideal: 1920, max: 1920 },
  height: { ideal: 1080, max: 1080 },
  frameRate: { ideal: 15, max: 15 },
};

// How long a kept recording waits for the recorder's last bytes: minutes
// of picture can take a while to be put together, and giving up loses
// them all. A discard does not wait.
const COLLECT_MS = 15_000;

// The operating system does not let this browser capture the screen.
export class ScreenBlockedError extends Error {
  constructor() {
    super(
      "Your system is blocking screen recording for this browser. Allow it in system settings, then try again.",
    );
  }
}

export function canRecordScreen(): boolean {
  return (
    canShareScreen() && canRecordVoice() && recorderFormat("screen") !== null
  );
}

// Asks what to share and starts recording it. Resolves with null when
// the picker was dismissed; rejects with a ScreenBlockedError when the
// system forbids the capture (api/screenRefusal.ts tells the two apart)
// and with an InputError when the screen could not be captured.
export async function startScreenRecorder(
  options: ScreenOptions,
): Promise<ScreenRecorder | null> {
  const format = recorderFormat("screen");
  if (!format || format === "wav") {
    throw new Error("This browser cannot record the screen.");
  }
  // Made before the picker, while the press that opened it still counts
  // (api/recorder.ts says why).
  const context = new AudioContext();
  let display: MediaStream;
  try {
    display = await navigator.mediaDevices.getDisplayMedia({
      video: PICTURE,
      audio: SCREEN_AUDIO as MediaTrackConstraints,
    });
  } catch (err) {
    context.close().catch(() => {});
    const refusal = screenRefusal(err);
    // Dismissing the picker is not an error to show.
    if (refusal === "dismissed") return null;
    if (refusal === "system") throw new ScreenBlockedError();
    throw new InputError("Screen", err);
  }
  const picture = display.getVideoTracks()[0];
  let mix: RecorderMix | null = null;
  let recorder: MediaRecorder;
  const parts: Blob[] = [];
  let stopped: Promise<void>;
  try {
    mix = createRecorderMix(context);
    // What the shared thing plays, where the browser handed it over.
    if (display.getAudioTracks().length > 0) mix.add(display);
    mix.resume();
    // Words on a screen want sharpness before smooth motion.
    picture.contentHint = "detail";
    // The mix's track is recorded whether or not anything feeds it, so
    // a recording with no sound at all is the same file with silence.
    recorder = new MediaRecorder(new MediaStream([picture, mix.track()]), {
      mimeType: format.mimeType,
      videoBitsPerSecond: CLIP_BITS_PER_SECOND.screen,
      audioBitsPerSecond: CLIP_BITS_PER_SECOND.voice,
    });
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) parts.push(event.data);
    };
    const active = recorder;
    stopped = new Promise<void>((resolve) => {
      active.onstop = () => resolve();
    });
    // No timeslice: one blob at the stop, whose header then holds the
    // clip's real length.
    recorder.start();
  } catch (err) {
    stopTracks(display);
    if (mix) mix.close();
    else context.close().catch(() => {});
    throw err;
  }
  const sound = mix;
  const startedAt = performance.now();
  const startedOn = new Date();

  // The microphone, once it has joined.
  let microphone: { stream: MediaStream; input: MixInput } | null = null;
  let muted = false;
  let closed = false;
  let settle: (recorded: Recorded | null) => void = () => {};
  const finished = new Promise<Recorded | null>((resolve) => {
    settle = resolve;
  });

  const dropMicrophone = () => {
    if (!microphone) return;
    const { stream, input } = microphone;
    microphone = null;
    stream.getAudioTracks()[0]?.removeEventListener("ended", onMicrophoneLost);
    input.remove();
    stopTracks(stream);
  };
  // Unplugged: the recording goes on without it.
  function onMicrophoneLost() {
    dropMicrophone();
    options.onMicrophone(false);
  }

  // Ends it all. The recorder is told to stop and everything is let go
  // at once, whatever happens next; a recording to keep is then put
  // together from what the recorder hands over. A recorder that failed
  // has stopped already and hands over what it had.
  const end = async (keep: boolean) => {
    if (closed) return;
    closed = true;
    clearInterval(timer);
    picture.removeEventListener("ended", onSharingStopped);
    const elapsedMs = performance.now() - startedAt;
    try {
      if (recorder.state !== "inactive") recorder.stop();
    } catch {
      // Stopped already.
    }
    stopTracks(display);
    dropMicrophone();
    sound.close();
    let recorded: Recorded | null = null;
    if (keep) {
      await Promise.race([
        stopped,
        new Promise<void>((resolve) => setTimeout(resolve, COLLECT_MS)),
      ]);
      const blob = new Blob(parts, { type: "video/mp4" });
      if (blob.size > 0 && elapsedMs > 0) {
        const name = clipFileName(
          "screen",
          startedOn,
          clipExtension("screen", format),
        );
        recorded = {
          file: new File([blob], name, { type: blob.type }),
          durationMs: Math.max(1, Math.round(elapsedMs)),
        };
      }
    }
    settle(recorded);
  };

  // The browser's own "Stop sharing", or the shared window closed: the
  // recording is kept.
  function onSharingStopped() {
    end(true);
  }
  picture.addEventListener("ended", onSharingStopped);
  // The encoder gave up: keep what it wrote, which arrives before its
  // stop.
  recorder.onerror = () => {
    end(true);
  };

  const timer = setInterval(() => {
    const elapsedMs = performance.now() - startedAt;
    options.onTick(elapsedMs);
    if (elapsedMs >= options.limitMs) end(true);
  }, SCREEN_TICK_MS);

  // Asked for only now, so the recording never waits on the browser's
  // question. Refused or missing, the recording goes without it.
  openMicrophone(options.microphoneId, true).then(
    (stream) => {
      // The recording ended while the browser was asking.
      if (closed) {
        stopTracks(stream);
        return;
      }
      let input: MixInput;
      try {
        input = sound.add(stream);
      } catch {
        stopTracks(stream);
        return;
      }
      input.setMuted(muted);
      microphone = { stream, input };
      stream.getAudioTracks()[0]?.addEventListener("ended", onMicrophoneLost);
      options.onMicrophone(true);
    },
    () => {},
  );

  return {
    setMicrophoneMuted: (next) => {
      muted = next;
      microphone?.input.setMuted(next);
    },
    stop: () => {
      end(true);
    },
    discard: () => {
      end(false);
    },
    finished,
  };
}
