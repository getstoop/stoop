import { useEffect, useId, useState } from "react";
import { denoiseAvailable, denoiseKnown } from "../api/denoiseAssets";
import {
  MAX_STRENGTH,
  MIN_STRENGTH,
  useNoiseRemovalStore,
} from "../api/noiseRemoval";
import { Switch } from "./Switch";

// "Remove background noise", in the microphone menu and in the camera
// and microphone check: the switch for
// Stoop's own noise-removal model and, while it is on, how much noise to
// remove. Only the control: the choice lives in api/noiseRemoval.ts and
// api/voiceNoiseRemoval.ts applies it to the call. Not drawn at all
// where the model cannot run or this server does not have it
// (api/denoiseAssets.ts). While the model is fetched and started the
// slider's place says so; after the model was turned off for not keeping
// up, a note says that until the switch is turned on again.
export function NoiseRemoval() {
  const available = useAvailable();
  const enabled = useNoiseRemovalStore((s) => s.enabled);
  const setEnabled = useNoiseRemovalStore((s) => s.setEnabled);
  const strength = useNoiseRemovalStore((s) => s.strength);
  const setStrength = useNoiseRemovalStore((s) => s.setStrength);
  const loading = useNoiseRemovalStore((s) => s.phase === "loading");
  const progress = useNoiseRemovalStore((s) => s.progress);
  const fellBack = useNoiseRemovalStore((s) => s.fellBack);
  const id = useId();
  const hintId = `${id}-hint`;
  const loadingId = `${id}-loading`;
  if (!available) return null;
  return (
    <div className="noise-removal">
      <div className="noise-removal-head">
        <div className="noise-removal-text">
          <label htmlFor={id}>Remove background noise</label>
          <span id={hintId} className="muted small">
            Cleans up typing, fans and other noise before your voice is sent.
            Uses more of this computer.
          </span>
        </div>
        <Switch
          id={id}
          checked={enabled}
          aria-describedby={hintId}
          onChange={(e) => setEnabled(e.target.checked)}
        />
      </div>
      {enabled && loading && (
        <div className="noise-removal-loading">
          {/* No value until the download's size is known. */}
          <progress
            max={1}
            value={progress > 0 ? progress : undefined}
            aria-labelledby={loadingId}
          />
          <p id={loadingId} className="muted small" role="status">
            Getting ready… This download happens once.
          </p>
        </div>
      )}
      {enabled && !loading && (
        <div className="noise-removal-strength">
          <input
            type="range"
            min={MIN_STRENGTH}
            max={MAX_STRENGTH}
            step={1}
            value={strength}
            aria-label="How much noise to remove"
            onChange={(e) => setStrength(Number(e.target.value))}
          />
          <div className="noise-removal-ends muted small" aria-hidden="true">
            <span>Less</span>
            <span>More</span>
          </div>
          <p className="muted small">
            More removes more noise, but your voice can start to sound less
            natural.
          </p>
        </div>
      )}
      {!enabled && fellBack && (
        <p className="noise-removal-note small" role="status">
          Turned off because this computer couldn't keep up. Your browser's own
          noise removal is back on.
        </p>
      )}
    </div>
  );
}

// Whether noise removal can be offered here. Asked once per page (the
// call asks as it starts), so a menu opened later knows at once.
function useAvailable(): boolean {
  const [available, setAvailable] = useState(denoiseKnown);
  useEffect(() => {
    let mounted = true;
    denoiseAvailable().then((answer) => {
      if (mounted) setAvailable(answer);
    });
    return () => {
      mounted = false;
    };
  }, []);
  return available;
}
