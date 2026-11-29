import { useEffect } from "react";
import { discardRecording } from "../../api/recording";
import { useRecorderStore } from "../../stores/recorder";
import { ScreenPill } from "./ScreenPill";
import { ScreenReview } from "./ScreenReview";

// A screen recording, drawn at the root of the signed-in app and not by
// the composer it began in, so it stays wherever the member goes: the
// pill while it records, then the review of the finished clip. Signing
// out takes this off the page, and with it whatever is being recorded,
// of any kind.
export function ScreenRecordingHost() {
  const state = useRecorderStore((s) =>
    s.recording?.kind === "screen" ? s.recording.state : null,
  );
  useEffect(() => () => discardRecording(), []);
  if (state === "recording" || state === "stopping") return <ScreenPill />;
  if (state === "review") return <ScreenReview />;
  return null;
}
