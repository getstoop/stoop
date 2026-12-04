import type { CSSProperties } from "react";
import { useEffect, useRef, useState } from "react";
import { useDismiss } from "../hooks/useDismiss";
import { DeviceList } from "./DeviceList";
import { DevicesIcon } from "./VoiceIcons";

// The stage bar's devices button and the panel it opens: the same rows
// the sidebar's voice bar shows (DeviceList), so a microphone, speaker
// or camera can be switched from the stage, which in full screen is the
// only bar on the page. Only the stage has it; the sidebar shows the
// rows already.
//
// It behaves as the volume panel does (VoiceVolume): fixed to the
// viewport above the button, closed by Escape, a click outside or a
// scroll. One thing more, because the stage bar fades when idle and the
// panel is inside it: focus goes into the panel as it opens, and the bar
// holds itself up while focus is inside it (StageBar), so an open panel
// is never left faded and click-through. Closing hands focus back to
// the button when it was in the panel, so it is not lost with the panel.

// Room for a device's name; a longer one is cut short with its full
// name in the row's tooltip.
const WIDTH = 280;
const GAP = 6;

// Centred over the button and clear of the window's edges.
function panelPosition(anchor: DOMRect): CSSProperties {
  const left = Math.min(
    Math.max(8, anchor.left + anchor.width / 2 - WIDTH / 2),
    window.innerWidth - WIDTH - 8,
  );
  return { left, bottom: window.innerHeight - anchor.top + GAP, width: WIDTH };
}

export function VoiceDevices() {
  const [open, setOpen] = useState(false);
  // Where the button was when the panel opened.
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) panelRef.current?.focus();
  }, [open]);

  const close = () => {
    if (panelRef.current?.contains(document.activeElement))
      buttonRef.current?.focus();
    setOpen(false);
  };
  useDismiss(open, ref, close);

  return (
    <div ref={ref} className="voice-devices-anchor">
      <button
        type="button"
        className={`icon-button ${open ? "open" : ""}`}
        aria-label="Devices"
        title="Devices"
        aria-haspopup="dialog"
        aria-expanded={open}
        ref={buttonRef}
        onClick={() => {
          if (open) {
            close();
            return;
          }
          setAnchor(buttonRef.current?.getBoundingClientRect() ?? null);
          setOpen(true);
        }}
      >
        <DevicesIcon />
      </button>
      {open && anchor && (
        <div
          ref={panelRef}
          className="voice-devices-panel popover"
          role="dialog"
          aria-label="Devices"
          tabIndex={-1}
          style={panelPosition(anchor)}
        >
          <DeviceList />
        </div>
      )}
    </div>
  );
}
