import {
  CLIP_BITS_PER_SECOND,
  CLIP_TYPES,
  type ClipFormat,
  type ClipKindName,
  clipExtension,
  clipFileName,
  clipFormat,
  reduceWaveform,
  WAV_SAMPLE_RATE,
  wavBytes,
} from "../core/clips";
import { loudness, rmsOf } from "./micLevel";
import { createDownsampler, joinPcm, toPcm16 } from "./recorderPcm";
// A file of its own in the build, never inlined: the page's policy
// loads worklet code from this origin only (script-src 'self').
import workletUrl from "./recorderWorklet.js?url&no-inline";

// Records a voice clip from the microphone, on its own: nothing here
// knows about voice rooms. The microphone runs through one AudioContext
// (source → analyser for the level, → a sink that records), so the
// input can be swapped under a running recording by replacing the
// source. The sink is a MediaRecorder writing AAC in MP4 where the
// browser can, and otherwise a worklet collecting PCM for a WAV file
// written here (core/clips.ts picks; docs/architecture/messaging.md →
// The composer). stores/recorder.ts is what the UI reads; api/recording.ts
// runs the one recording the app allows. A camera clip is
// api/cameraRecorder.ts, which opens its devices through openInput.

export type Recorded = {
  file: File;
  durationMs: number;
  // A voice clip's 64 loudness bytes, one per bar.
  waveform?: Uint8Array;
};

export type RecorderOptions = {
  // The saved input; the default one when it is gone or not given.
  deviceId?: string;
  // The recording stops itself here, keeping what it has.
  limitMs: number;
  // Every TICK_MS while recording: time so far and the level, 0..1.
  onTick: (tick: { elapsedMs: number; level: number }) => void;
};

export interface Recorder {
  // The input in use, as the browser names it.
  deviceId(): string | undefined;
  // Swaps the input without stopping. Rejects, keeping the old one,
  // when the new one cannot be opened.
  switchDevice(deviceId: string): Promise<void>;
  // Ends the recording and keeps it.
  stop(): Promise<Recorded | null>;
  // Ends the recording and throws it away.
  discard(): void;
  // Settles once, however the recording ends: the clip for a stop, the
  // limit or a lost device, null for a discard or a recording that came
  // to nothing (an encoder that failed).
  finished: Promise<Recorded | null>;
}

export const TICK_MS = 50;
const WORKLET_NAME = "stoop-pcm-collector";
// How long a stop waits for the worklet's last samples.
const FLUSH_MS = 500;

export function canRecordVoice(): boolean {
  return (
    typeof navigator !== "undefined" &&
    !!navigator.mediaDevices?.getUserMedia &&
    typeof MediaRecorder !== "undefined" &&
    typeof AudioContext !== "undefined"
  );
}

// What this browser records a kind of clip as.
export function recorderFormat(kind: ClipKindName): ClipFormat {
  const supported =
    typeof MediaRecorder === "undefined"
      ? []
      : CLIP_TYPES[kind].filter((type) => MediaRecorder.isTypeSupported(type));
  return clipFormat(kind, supported);
}

export function voiceFormat(): ClipFormat {
  return recorderFormat("voice");
}

export const stopTracks = (stream: MediaStream) => {
  for (const track of stream.getTracks()) track.stop();
};

// The browser's voice processing for clips and recordings. The call and
// the microphone menu's level test ask for theirs in outgoingMic.ts.
const PROCESSING = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
};

// One input of a kind, as asked for: the device with this id, or the
// default one when none is given, or when orDefault and that device is
// gone.
export async function openInput(
  kind: "audio" | "video",
  asked: MediaTrackConstraints,
  deviceId: string | undefined,
  orDefault: boolean,
): Promise<MediaStream> {
  if (!deviceId) {
    return navigator.mediaDevices.getUserMedia({ [kind]: asked });
  }
  try {
    return await navigator.mediaDevices.getUserMedia({
      [kind]: { ...asked, deviceId: { exact: deviceId } },
    });
  } catch (err) {
    const name = err instanceof Error ? err.name : "";
    // The saved device is gone: record from the default one.
    if (
      orDefault &&
      (name === "OverconstrainedError" || name === "NotFoundError")
    ) {
      return openInput(kind, asked, undefined, false);
    }
    throw err;
  }
}

export function openMicrophone(
  deviceId: string | undefined,
  orDefault: boolean,
): Promise<MediaStream> {
  return openInput("audio", PROCESSING, deviceId, orDefault);
}

type Graph = {
  context: AudioContext;
  source: MediaStreamAudioSourceNode;
  analyser: AnalyserNode;
};

function buildGraph(context: AudioContext, stream: MediaStream): Graph {
  const source = context.createMediaStreamSource(stream);
  const analyser = context.createAnalyser();
  analyser.fftSize = 2048;
  source.connect(analyser);
  return { context, source, analyser };
}

// The WAV path asks for a context at the file's own rate, so the
// browser does the resampling.
function openContext(wav: boolean): AudioContext {
  if (wav) {
    try {
      return new AudioContext({ sampleRate: WAV_SAMPLE_RATE });
    } catch {
      // Not a rate this browser offers: the default one, below.
    }
  }
  return new AudioContext();
}

// The microphone joined to the context. A browser that will not join a
// microphone to a context at another rate throws; the WAV path then
// takes a context at the default rate, and the samples are brought down
// in code.
function openGraph(
  first: AudioContext,
  stream: MediaStream,
  wav: boolean,
): Graph {
  try {
    return buildGraph(first, stream);
  } catch (err) {
    first.close().catch(() => {});
    if (!wav) throw err;
  }
  const context = new AudioContext();
  try {
    return buildGraph(context, stream);
  } catch (err) {
    context.close().catch(() => {});
    throw err;
  }
}

// What the source feeds besides the analyser, and how its recording is
// read back at the end.
type Sink = {
  node: AudioNode;
  // The file's bytes and type, and its length where the samples give it
  // exactly.
  collect(): Promise<{ blob: Blob; durationMs?: number }>;
  abandon(): void;
};

// onFail: the encoder gave up, and the recording has nothing more to
// take.
function mp4Sink(
  context: AudioContext,
  mimeType: string,
  onFail: () => void,
): Sink {
  // One channel: a voice is mono, and at this bitrate Chrome's AAC
  // encoder refuses two ("Encoder initialization failed").
  const node = new MediaStreamAudioDestinationNode(context, {
    channelCount: 1,
    channelCountMode: "explicit",
  });
  const recorder = new MediaRecorder(node.stream, {
    mimeType,
    audioBitsPerSecond: CLIP_BITS_PER_SECOND.voice,
  });
  const parts: Blob[] = [];
  recorder.ondataavailable = (event) => {
    if (event.data.size > 0) parts.push(event.data);
  };
  recorder.onerror = onFail;
  // No timeslice: one blob at the stop, whose header then holds the
  // clip's real length. Sliced, Chrome writes a length of zero.
  recorder.start();
  return {
    node,
    collect: async () => {
      if (recorder.state !== "inactive") {
        await new Promise<void>((resolve) => {
          recorder.onstop = () => resolve();
          recorder.stop();
        });
      }
      return { blob: new Blob(parts, { type: "audio/mp4" }) };
    },
    abandon: () => {
      if (recorder.state !== "inactive") recorder.stop();
    },
  };
}

// limitMs: the file holds no more than this, whatever arrived between
// the limit and the stop, so it fits what the limit was worked out for.
async function wavSink(context: AudioContext, limitMs: number): Promise<Sink> {
  await context.audioWorklet.addModule(workletUrl);
  // One mono channel: the browser mixes the microphone down on the way in.
  const node = new AudioWorkletNode(context, WORKLET_NAME, {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    channelCount: 1,
    channelCountMode: "explicit",
    channelInterpretation: "speakers",
  });
  const rate = Math.min(context.sampleRate, WAV_SAMPLE_RATE);
  const downsample = createDownsampler(context.sampleRate, rate);
  const chunks: Int16Array[] = [];
  let flushed: (() => void) | null = null;
  node.port.onmessage = (event: MessageEvent<Float32Array | null>) => {
    if (event.data) chunks.push(toPcm16(downsample(event.data)));
    else flushed?.();
  };
  // Its output is silence; joined to the speakers so that every browser
  // keeps running it.
  node.connect(context.destination);
  return {
    node,
    collect: async () => {
      await new Promise<void>((resolve) => {
        flushed = resolve;
        setTimeout(resolve, FLUSH_MS);
        node.port.postMessage(null);
      });
      const samples = joinPcm(chunks, (limitMs / 1000) * rate);
      return {
        blob: new Blob([wavBytes(samples, rate).buffer as ArrayBuffer], {
          type: "audio/wav",
        }),
        durationMs: (samples.length / rate) * 1000,
      };
    },
    abandon: () => {},
  };
}

// Asks for the microphone and starts recording. Rejects with the
// browser's own error when the microphone is refused, missing or busy.
export async function startVoiceRecorder(
  options: RecorderOptions,
): Promise<Recorder> {
  const format = voiceFormat();
  if (!format) throw new Error("This browser cannot record a voice clip.");
  // Made before the microphone is asked for, while the press that
  // started this still counts: a context made after the wait can start
  // suspended, and stay so.
  const pressed = openContext(format === "wav");
  let stream: MediaStream;
  try {
    stream = await openMicrophone(options.deviceId, true);
  } catch (err) {
    pressed.close().catch(() => {});
    throw err;
  }
  let graph: Graph;
  let sink: Sink;
  // Set once the recording is running; a sink that fails before then
  // has nothing to end.
  let fail = () => {};
  try {
    graph = openGraph(pressed, stream, format === "wav");
    try {
      graph.context.resume().catch(() => {});
      sink =
        format === "wav"
          ? await wavSink(graph.context, options.limitMs)
          : mp4Sink(graph.context, format.mimeType, () => fail());
    } catch (err) {
      graph.context.close().catch(() => {});
      throw err;
    }
  } catch (err) {
    stopTracks(stream);
    throw err;
  }
  const { context, analyser } = graph;
  let source = graph.source;
  source.connect(sink.node);

  const startedAt = performance.now();
  const startedOn = new Date();
  // One level per TICK_MS of recording, for the waveform.
  const levels: number[] = [];
  const samples = new Float32Array(analyser.fftSize);
  let ended = false;
  let settle: (recorded: Recorded | null) => void = () => {};
  const finished = new Promise<Recorded | null>((resolve) => {
    settle = resolve;
  });

  const release = () => {
    stopTracks(stream);
    source.disconnect();
    context.close().catch(() => {});
  };

  const end = async (keep: boolean) => {
    if (ended) return finished;
    ended = true;
    clearInterval(timer);
    stream.getAudioTracks()[0]?.removeEventListener("ended", onDeviceLost);
    const elapsedMs = performance.now() - startedAt;
    let recorded: Recorded | null = null;
    try {
      if (keep) {
        const { blob, durationMs = elapsedMs } = await sink.collect();
        if (blob.size > 0 && durationMs > 0) {
          const name = clipFileName(
            "voice",
            startedOn,
            clipExtension("voice", format),
          );
          recorded = {
            file: new File([blob], name, { type: blob.type }),
            durationMs: Math.max(1, Math.round(durationMs)),
            waveform: reduceWaveform(levels),
          };
        }
      } else {
        sink.abandon();
      }
    } catch {
      // Nothing to keep: it ends as a discard does.
    } finally {
      release();
    }
    settle(recorded);
    return finished;
  };

  // The input was unplugged: stop, keeping what was captured.
  const onDeviceLost = () => {
    end(true);
  };
  fail = onDeviceLost;
  stream.getAudioTracks()[0]?.addEventListener("ended", onDeviceLost);

  const timer = setInterval(() => {
    analyser.getFloatTimeDomainData(samples);
    const level = loudness(rmsOf(samples));
    const elapsedMs = performance.now() - startedAt;
    // A tab in the background ticks slowly: the level stands for every
    // tick since the last, so the bars stay even in time.
    while (levels.length < elapsedMs / TICK_MS) levels.push(level);
    options.onTick({ elapsedMs, level });
    if (elapsedMs >= options.limitMs) end(true);
  }, TICK_MS);

  // One switch at a time, in the order asked.
  let switching: Promise<void> = Promise.resolve();
  const switchTo = async (deviceId: string) => {
    if (ended) return;
    const next = await openMicrophone(deviceId, false);
    if (ended) {
      stopTracks(next);
      return;
    }
    let nextSource: MediaStreamAudioSourceNode | null = null;
    try {
      nextSource = context.createMediaStreamSource(next);
      nextSource.connect(analyser);
      nextSource.connect(sink.node);
    } catch (err) {
      nextSource?.disconnect();
      stopTracks(next);
      throw err;
    }
    stream.getAudioTracks()[0]?.removeEventListener("ended", onDeviceLost);
    source.disconnect();
    stopTracks(stream);
    stream = next;
    source = nextSource;
    stream.getAudioTracks()[0]?.addEventListener("ended", onDeviceLost);
  };

  return {
    deviceId: () => stream.getAudioTracks()[0]?.getSettings().deviceId,
    switchDevice: (deviceId) => {
      const result = switching.then(() => switchTo(deviceId));
      switching = result.catch(() => {});
      return result;
    },
    stop: () => end(true),
    discard: () => {
      end(false);
    },
    finished,
  };
}
