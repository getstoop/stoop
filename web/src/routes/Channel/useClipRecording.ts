import { useEffect, useRef } from "react";
import { MAX_ATTACHMENTS } from "../../api/files";
import {
  enterComposer,
  failScreenClip,
  leaveRecording,
  type RecordableKind,
  startRecording,
  takeClip,
} from "../../api/recording";
import {
  type FinishedClip,
  type RecordingPlace,
  recordingAt,
  sameOrigin,
  useRecorderStore,
} from "../../stores/recorder";
import { useVoiceStore } from "../../stores/voice";

// A composer's side of clip recording (api/recording.ts runs the one
// recording the app allows): which kind is running here, why one cannot
// start, and the press that starts it. A finished clip and a start that
// failed come back through onClip and onError. Leaving the conversation
// discards a voice or camera clip being made in it, as it drops the
// files picked there. A screen recording is not this composer's to draw
// or to end: it is shown at the root of the app, and only its finished
// clip comes here, however long after and from wherever it was added.
// It holds a place among this composer's files from its start to the
// end of its review (holding), and a clip that would still be one file
// too many stays with its review, which says so.
export function useClipRecording({
  channelId,
  threadRootId,
  place,
  maxUploadBytes,
  hasRoom,
  onClip,
  onError,
}: {
  channelId: string;
  threadRootId?: string;
  // Where this composer is, for a recording drawn away from it.
  place: RecordingPlace;
  maxUploadBytes: number;
  // Whether one more file fits this composer now.
  hasRoom: () => boolean;
  onClip: (clip: FinishedClip) => void;
  onError: (message: string) => void;
}) {
  const kind = useRecorderStore((s) =>
    recordingAt(s, { channelId, threadRootId }) &&
    s.recording?.kind !== "screen"
      ? (s.recording?.kind ?? null)
      : null,
  );
  const holding = useRecorderStore(
    (s) =>
      recordingAt(s, { channelId, threadRootId }) &&
      s.recording?.kind === "screen",
  );
  const busy = useRecorderStore((s) => s.recording !== null);
  // The call has the microphone, and a clip would record over it.
  const inCall = useVoiceStore((s) => s.connection !== null || s.switching);
  const finished = useRecorderStore((s) => s.finished);
  const error = useRecorderStore((s) => s.error);
  const handlers = useRef({ onClip, onError, hasRoom });
  handlers.current = { onClip, onError, hasRoom };

  // Taken a moment after the composer has settled where it is, not in
  // the effect itself: a composer that has just arrived there for a
  // waiting screen recording first empties its files, and in development
  // mounts twice.
  useEffect(() => {
    if (!finished) return;
    const settled = setTimeout(() => {
      const origin = { channelId, threadRootId };
      const waiting = useRecorderStore.getState().finished;
      if (
        waiting?.kind === "screen" &&
        sameOrigin(waiting.origin, origin) &&
        !handlers.current.hasRoom()
      ) {
        failScreenClip(
          `That message already has ${MAX_ATTACHMENTS} files. Remove one, then add this.`,
        );
        return;
      }
      const clip = takeClip(origin);
      if (clip) handlers.current.onClip(clip);
    }, 0);
    return () => clearTimeout(settled);
  }, [finished, channelId, threadRootId]);

  useEffect(() => {
    if (!error || !sameOrigin(error.origin, { channelId, threadRootId }))
      return;
    useRecorderStore.setState({ error: null });
    handlers.current.onError(error.message);
  }, [error, channelId, threadRootId]);

  useEffect(() => {
    const left = enterComposer({ channelId, threadRootId });
    return () => {
      left();
      leaveRecording({ channelId, threadRootId });
    };
  }, [channelId, threadRootId]);

  return {
    // Whether a recording is drawn by this composer, and its kind: a
    // voice clip's strip, or a camera clip's dialog.
    recording: kind !== null,
    kind,
    // A screen recording made here, running or under review.
    holding,
    blocked: inCall
      ? "Leave the call to record"
      : busy
        ? "Already recording"
        : undefined,
    record: (wanted: RecordableKind) =>
      startRecording(
        wanted,
        { channelId, threadRootId },
        maxUploadBytes,
        place,
      ),
  };
}
