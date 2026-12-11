import { type ReactNode, useEffect, useState } from "react";
import { startMicTest } from "../api/micTest";
import { useNoiseRemovalStore } from "../api/noiseRemoval";
import { useVoiceStore } from "../stores/voice";

// The meter's segments, the first that says you are being heard, and the
// first drawn as running hot.
const SEGMENTS = 24;
const HEARD = 6;
const HOT = 22;
const INDEXES = Array.from({ length: SEGMENTS }, (_, index) => index + 1);

const lit = (level: number) =>
  Math.round(Math.min(1, Math.max(0, level)) * SEGMENTS);

// A reading of the microphone taken by someone else, 0 to 1, and what
// to say beside the title while it is shown.
export interface LevelReading {
  level: number;
  status: ReactNode;
}

// "Input level", in the microphone menu and in the camera and
// microphone check: a segmented meter of the chosen microphone, a word
// on whether it hears you, and (hint) a line saying how to test it.
// Unmuted it reads the call's own meter (api/voiceLevel.ts), the level
// others hear. Muted that meter is dark, so this opens the device for
// itself (api/micTest.ts) for as long as it is shown: the effect's
// cleanup stops the capture when it goes, the mute ends, or another
// microphone is picked. Nothing of it reaches the call, and the line
// says only you can see it. The test asks for the capture the call has
// (api/noiseRemoval.ts) and opens again whenever the call reopens its
// own, which stops it first.
//
// While a reading is handed in (the check's recorded test measures its
// own microphone), that is what the meter shows, and nothing is opened
// here. onError hears why the microphone would not open, and null when
// that no longer holds.
export function InputLevel({
  deviceId,
  hint = true,
  reading,
  onError,
}: {
  deviceId: string;
  hint?: boolean;
  reading?: LevelReading | null;
  onError?: (message: string | null) => void;
}) {
  const muted = useVoiceStore((s) => s.muted);
  const live = useVoiceStore((s) => lit(s.micLevel.level));
  const capture = useNoiseRemovalStore((s) => s.capture);
  const reopened = useNoiseRemovalStore((s) => s.reopened);
  const [tested, setTested] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const given = !!reading;

  // biome-ignore lint/correctness/useExhaustiveDependencies: reopened is the call reopening its microphone, which stopped the test; it opens again
  useEffect(() => {
    setTested(0);
    setError(null);
    if (!muted || given) return;
    return startMicTest(
      deviceId,
      capture,
      (level) => setTested(lit(level)),
      setError,
    );
  }, [muted, given, deviceId, capture, reopened]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: told when the error changes, whoever is listening by then
  useEffect(() => {
    onError?.(error);
  }, [error]);

  const segments = reading ? lit(reading.level) : muted ? tested : live;
  const heard = segments >= HEARD;
  return (
    <div className="input-level">
      <div className="input-level-head">
        <span className="input-level-title">Input level</span>
        {!error &&
          (reading ? (
            reading.status
          ) : (
            <span className={`input-level-status ${heard ? "heard" : ""}`}>
              {heard ? "Picking you up" : "Listening…"}
            </span>
          ))}
      </div>
      {error ? (
        <p className="muted small input-level-text">{error}</p>
      ) : (
        <>
          {/* biome-ignore lint/a11y/useSemanticElements: a <meter> cannot be drawn as segments */}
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
          {hint && (
            <p className="muted small input-level-text">
              Say something to test this microphone.
              {muted && " You're muted, so only you can see this."}
            </p>
          )}
        </>
      )}
    </div>
  );
}
