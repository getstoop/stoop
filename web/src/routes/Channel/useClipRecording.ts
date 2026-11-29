import { useEffect, useRef } from "react";
import { leaveRecording, startRecording } from "../../api/recording";
import {
  type FinishedClip,
  recordingAt,
  sameOrigin,
  useRecorderStore,
} from "../../stores/recorder";
import { useVoiceStore } from "../../stores/voice";

// A composer's side of clip recording (api/recording.ts runs the one
// recording the app allows): whether one is running here, why one cannot
// start, and the press that starts it. A finished clip and a start that
// failed come back through onClip and onError. Leaving the conversation
// discards a recording made in it, as it drops the files picked there.
export function useClipRecording({
  channelId,
  threadRootId,
  maxUploadBytes,
  onClip,
  onError,
}: {
  channelId: string;
  threadRootId?: string;
  maxUploadBytes: number;
  onClip: (clip: FinishedClip) => void;
  onError: (message: string) => void;
}) {
  const recording = useRecorderStore((s) =>
    recordingAt(s, { channelId, threadRootId }),
  );
  const busy = useRecorderStore((s) => s.recording !== null);
  // The call has the microphone, and a clip would record over it.
  const inCall = useVoiceStore((s) => s.connection !== null || s.switching);
  const finished = useRecorderStore((s) => s.finished);
  const error = useRecorderStore((s) => s.error);
  const handlers = useRef({ onClip, onError });
  handlers.current = { onClip, onError };

  useEffect(() => {
    if (!finished || !sameOrigin(finished.origin, { channelId, threadRootId }))
      return;
    useRecorderStore.setState({ finished: null });
    handlers.current.onClip(finished);
  }, [finished, channelId, threadRootId]);

  useEffect(() => {
    if (!error || !sameOrigin(error.origin, { channelId, threadRootId }))
      return;
    useRecorderStore.setState({ error: null });
    handlers.current.onError(error.message);
  }, [error, channelId, threadRootId]);

  useEffect(
    () => () => leaveRecording({ channelId, threadRootId }),
    [channelId, threadRootId],
  );

  return {
    recording,
    blocked: inCall
      ? "Leave the call to record"
      : busy
        ? "Already recording"
        : undefined,
    record: () => startRecording({ channelId, threadRootId }, maxUploadBytes),
  };
}
