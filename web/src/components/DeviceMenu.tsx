import type { CSSProperties } from "react";
import { useEffect, useRef, useState } from "react";
import {
  type DeviceKind,
  switchCamera,
  switchMicrophone,
  switchSpeaker,
} from "../api/voice";
import { useDevices } from "../hooks/useDevices";
import { useDismiss } from "../hooks/useDismiss";
import { ChevronIcon } from "./Icons";

const KIND: Record<
  DeviceKind,
  { label: string; name: string; none: string; pick: (id: string) => unknown }
> = {
  audioinput: {
    label: "Choose microphone",
    name: "Microphone",
    none: "No microphone found.",
    pick: switchMicrophone,
  },
  audiooutput: {
    label: "Choose speaker",
    name: "Speaker",
    none: "No speaker found.",
    pick: switchSpeaker,
  },
  videoinput: {
    label: "Choose camera",
    name: "Camera",
    none: "No camera found.",
    pick: switchCamera,
  },
};

// Room for a device's name; a longer one wraps.
const WIDTH = 280;
const GAP = 6;

function menuPosition(anchor: DOMRect): CSSProperties {
  const left = Math.min(
    Math.max(8, anchor.left + anchor.width / 2 - WIDTH / 2),
    window.innerWidth - WIDTH - 8,
  );
  return { left, bottom: window.innerHeight - anchor.top + GAP, width: WIDTH };
}

// The stage bar's caret beside the camera, the mic or the volume, and the
// menu it opens: the devices of that kind, the one in use marked, a click
// switches to it. The list follows devices plugged in or unplugged
// (useDevices). While `enabled` is false the menu shows `offNote`: the
// camera's list is empty until the camera is on, because its labels need
// its permission.
//
// The menu is fixed to the viewport above the caret, so the pill cannot
// clip it, and closes on Escape, a press or focus outside, or a scroll
// (useDismiss), so it and the volume panel are never open together. The
// bar fades when idle and the menu is inside it, so focus goes into the
// menu as it opens and the bar holds itself up while focus is inside it
// (StageBar). Closing hands focus back to the caret when it was in the
// menu.
export function DeviceMenu({
  kind,
  enabled,
  offNote,
}: {
  kind: DeviceKind;
  enabled: boolean;
  offNote: string;
}) {
  const { devices, active } = useDevices(kind, enabled);
  const { label, name, none, pick } = KIND[kind];
  const [open, setOpen] = useState(false);
  // Where the caret was when the menu opened.
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const caretRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) menuRef.current?.focus();
  }, [open]);

  const close = () => {
    if (menuRef.current?.contains(document.activeElement))
      caretRef.current?.focus();
    setOpen(false);
  };
  useDismiss(open, ref, close);

  // As the sidebar's row does: an unknown active device reads as the first.
  const current = (devices.find((d) => d.deviceId === active) ?? devices[0])
    ?.deviceId;
  const note = !enabled ? offNote : devices.length === 0 ? none : null;

  return (
    <div ref={ref} className="caret-menu">
      <button
        type="button"
        className={`icon-button caret ${open ? "open" : ""}`}
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        ref={caretRef}
        onClick={() => {
          if (open) {
            close();
            return;
          }
          setAnchor(caretRef.current?.getBoundingClientRect() ?? null);
          setOpen(true);
        }}
      >
        <ChevronIcon />
      </button>
      {open && anchor && (
        <div
          ref={menuRef}
          className="caret-menu-panel popover"
          role="dialog"
          aria-label={label}
          tabIndex={-1}
          style={menuPosition(anchor)}
        >
          {note ? (
            <p className="muted small caret-menu-note">{note}</p>
          ) : (
            devices.map((d) => (
              <button
                key={d.deviceId}
                type="button"
                className="option"
                aria-pressed={d.deviceId === current}
                onClick={() => {
                  pick(d.deviceId);
                  close();
                }}
              >
                <span className="caret-menu-mark" aria-hidden="true">
                  {d.deviceId === current ? "•" : ""}
                </span>
                <span>{d.label || name}</span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
