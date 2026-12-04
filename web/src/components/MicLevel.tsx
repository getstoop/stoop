import { litSegments, SEGMENTS } from "../api/micLevel";
import { useVoiceStore } from "../stores/voice";

// The strip has fewer segments than the meter's scale (api/micLevel.ts);
// a reading lights the strip's segments in proportion, rounding up, so
// anything the scale lights lights at least one here.
const STRIP = 6;
const INDEXES = Array.from({ length: STRIP }, (_, index) => index + 1);

// Your own mic's level, a thin strip along the bottom of the sidebar's
// mic tile (VoiceActions): segments lit from the left as you talk, dark
// while muted. The numbers come from api/voiceLevel.ts through the
// store; this only draws them. It sits inside the mute button, whose
// label and title speak for it, so it is hidden from assistive tech.
//
// It selects the segment count, not the level, so it renders only when a
// segment changes rather than on every sample.
export function MicLevel() {
  const lit = useVoiceStore((s) =>
    s.muted ? 0 : Math.ceil((litSegments(s.micLevel.level) * STRIP) / SEGMENTS),
  );
  return (
    <span className="mic-level" aria-hidden="true">
      {INDEXES.map((segment) => (
        <span key={segment} className={segment <= lit ? "lit" : undefined} />
      ))}
    </span>
  );
}
