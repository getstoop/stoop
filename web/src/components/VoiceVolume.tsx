import { useId, useRef, useState } from "react";
import {
  PANEL_WIDTH,
  type PopoverBox,
  popoverAbove,
} from "../api/popoverAbove";
import {
  DEFAULT_VOLUME,
  MAX_VOLUME,
  useVoiceVolumeStore,
  VOLUME_STEP,
} from "../api/voiceVolume";
import { useDevices } from "../hooks/useDevices";
import { useDismiss } from "../hooks/useDismiss";
import { useVoiceStore } from "../stores/voice";
import { DeviceOptions } from "./DeviceOptions";
import { Switch } from "./Switch";
import { SpeakerIcon } from "./VoiceIcons";

// The volume button of the voice controls and the panel it opens: how
// loud the call plays on this device, 0 to 300%, one slider for
// everyone in it. The value lives in api/voiceVolume.ts and the sound is
// set in api/voice.ts; this is only the control. Under the slider three
// words mark its ends and the as-sent point; the readout stays a number,
// since the keys step by 10 and the number is what moves. Under the
// marks, the "Even out voices" switch: it lives here and not on Account
// → Voice because that tab is hidden inside the desktop app, and the
// popover reaches both. Reset puts the volume back and leaves the switch
// alone. On the stage, where the browser can choose the call's output
// (`output`), the panel opens with the outputs to pick from
// (DeviceOptions); a pick leaves the panel open. The sidebar lists them
// as a row of its own (DeviceList). The panel is fixed to the viewport
// above the button, as the device menus are (popoverAbove), so the stage
// bar's pill cannot clip it; Escape, a click outside, a scroll or the
// button again closes it, and focus inside it goes back to the button.

// The slider's thumb is the browser's own (voice.css keeps the native
// control), about this wide everywhere. Its centre travels from half a
// thumb in from one end to half a thumb short of the other, so a mark
// under a value sits at that fraction of the track less the thumb, plus
// the half.
const THUMB = 16;

// Where the thumb's centre is for a value, as a CSS length.
function markLeft(value: number): string {
  const f = value / MAX_VOLUME;
  return `calc(${f * 100}% + ${(0.5 - f) * THUMB}px)`;
}

export function VoiceVolume({ output = false }: { output?: boolean }) {
  const volume = useVoiceVolumeStore((s) => s.volume);
  const setVolume = useVoiceVolumeStore((s) => s.setVolume);
  const evenOut = useVoiceVolumeStore((s) => s.evenOut);
  const setEvenOut = useVoiceVolumeStore((s) => s.setEvenOut);
  const [open, setOpen] = useState(false);
  // Where the panel goes, worked out from the button as it opens.
  const [box, setBox] = useState<PopoverBox | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const id = useId();
  const evenId = `${id}-even`;
  const evenHintId = `${id}-even-hint`;

  const close = () => {
    if (panelRef.current?.contains(document.activeElement))
      buttonRef.current?.focus();
    setOpen(false);
  };
  useDismiss(open, ref, close);

  const boosted = volume > DEFAULT_VOLUME;
  const label = `Voice volume · ${volume}%`;
  return (
    <div ref={ref} className="voice-volume-anchor">
      <button
        type="button"
        className={`icon-button ${open ? "open" : ""}`}
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        ref={buttonRef}
        onClick={() => {
          if (open) {
            close();
            return;
          }
          const anchor = buttonRef.current?.getBoundingClientRect();
          if (!anchor) return;
          setBox(
            popoverAbove(anchor, PANEL_WIDTH, {
              width: window.innerWidth,
              height: window.innerHeight,
            }),
          );
          setOpen(true);
        }}
      >
        <SpeakerIcon off={volume === 0} boosted={boosted} />
      </button>
      {open && box && (
        <div
          ref={panelRef}
          className="voice-volume popover"
          role="dialog"
          aria-label="Voice volume"
          style={box}
        >
          {output && <OutputSection />}
          <div className="voice-volume-level">
            <div className="voice-volume-head">
              <label htmlFor={id}>Voice volume</label>
              <output htmlFor={id} className={boosted ? "boosted" : ""}>
                {volume}%
              </output>
            </div>
            <input
              id={id}
              type="range"
              min={0}
              max={MAX_VOLUME}
              step={VOLUME_STEP}
              value={volume}
              onChange={(e) => setVolume(Number(e.target.value))}
            />
            <div className="voice-volume-marks" aria-hidden="true">
              <span>Off</span>
              <span style={{ left: markLeft(DEFAULT_VOLUME) }}>Normal</span>
              <span>Loudest</span>
            </div>
          </div>
          <div className="voice-volume-even">
            <div className="voice-volume-even-text">
              <label htmlFor={evenId}>Even out voices</label>
              <span id={evenHintId} className="muted">
                Quiet and loud people sound closer. Louder volumes may distort.
              </span>
            </div>
            <Switch
              id={evenId}
              checked={evenOut}
              aria-describedby={evenHintId}
              onChange={(e) => setEvenOut(e.target.checked)}
            />
          </div>
          <button
            type="button"
            className="link"
            onClick={() => setVolume(DEFAULT_VOLUME)}
          >
            Reset
          </button>
        </div>
      )}
    </div>
  );
}

// The outputs to play the call through, at the top of the panel. Until
// the room is up there is nothing to switch, and the section is left out.
function OutputSection() {
  const connected = useVoiceStore((s) => s.connection?.status === "connected");
  const { devices, current } = useDevices("audiooutput", connected);
  const titleId = useId();
  if (!connected || devices.length === 0) return null;
  return (
    <section className="voice-volume-output" aria-labelledby={titleId}>
      <h2 id={titleId} className="eyebrow device-menu-title">
        Output
      </h2>
      <DeviceOptions kind="audiooutput" devices={devices} current={current} />
    </section>
  );
}
