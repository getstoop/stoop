import { useEffect, useState } from "react";
import { recordingStatus } from "../../api/deviceCheckRules";
import { startMicTest } from "../../api/micTest";
import { useNoiseRemovalStore } from "../../api/noiseRemoval";
import { useDeviceCheckStore } from "../../stores/deviceCheck";
import { useVoiceStore } from "../../stores/voice";

// The microphone menu's meter (DeviceMenu/InputLevel.tsx), which this
// draws again with the same classes and the same numbers.
const SEGMENTS = 24;
const HEARD = 6;
const HOT = 22;
const INDEXES = Array.from({ length: SEGMENTS }, (_, index) => index + 1);

const lit = (level: number) =>
  Math.round(Math.min(1, Math.max(0, level)) * SEGMENTS);

// The camera and microphone check's "Input level": the microphone
// menu's meter and its word on whether you are heard, read the way the
// menu reads them: the call's own meter while unmuted, and a capture of
// the chosen microphone for the meter alone while muted
// (api/micTest.ts), which is what a test makes you. While a test is
// recording, the word's place has a dot and the time so far.
export function CheckLevel({ deviceId }: { deviceId: string }) {
  const muted = useVoiceStore((s) => s.muted);
  const live = useVoiceStore((s) => lit(s.micLevel.level));
  const capture = useNoiseRemovalStore((s) => s.capture);
  const reopened = useNoiseRemovalStore((s) => s.reopened);
  const [tested, setTested] = useState(0);
  const [error, setError] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reopened is the call reopening its microphone, which stopped the test; it opens again
  useEffect(() => {
    setTested(0);
    setError(null);
    if (!muted) return;
    return startMicTest(
      deviceId,
      capture,
      (level) => setTested(lit(level)),
      setError,
    );
  }, [muted, deviceId, capture, reopened]);

  const segments = muted ? tested : live;
  const heard = segments >= HEARD;
  return (
    <div className="device-check-level">
      <div className="input-level-head">
        <span className="input-level-title">Input level</span>
        {!error && <Status heard={heard} />}
      </div>
      {error ? (
        <p className="muted small input-level-text">{error}</p>
      ) : (
        // biome-ignore lint/a11y/useSemanticElements: a <meter> cannot be drawn as segments
        <span
          role="meter"
          className="input-level-meter"
          aria-label="Microphone input level"
          aria-valuemin={0}
          aria-valuemax={SEGMENTS}
          aria-valuenow={segments}
        >
          {INDEXES.map((segment) => (
            <span
              key={segment}
              className={
                segment > segments
                  ? undefined
                  : segment >= HOT
                    ? "lit hot"
                    : "lit"
              }
            />
          ))}
        </span>
      )}
    </div>
  );
}

// The word beside the title: the menu's, or the recording's time.
function Status({ heard }: { heard: boolean }) {
  const recording = useDeviceCheckStore(
    (s) => s.stage === "recording" || s.stage === "stopping",
  );
  // Whole seconds, so it renders once a second and not per tick.
  const seconds = useDeviceCheckStore((s) => Math.floor(s.elapsedMs / 1000));
  if (recording)
    return (
      <span className="input-level-status device-check-recording">
        <span className="device-check-dot" aria-hidden="true" />
        {recordingStatus(seconds * 1000)}
      </span>
    );
  return (
    <span className={`input-level-status ${heard ? "heard" : ""}`}>
      {heard ? "Picking you up" : "Listening…"}
    </span>
  );
}
