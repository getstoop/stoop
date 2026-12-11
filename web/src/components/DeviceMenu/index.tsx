import { useEffect, useId, useRef, useState } from "react";
import { openDeviceCheck } from "../../api/deviceCheck";
import { deviceName } from "../../api/deviceLabel";
import {
  PANEL_WIDTH,
  type PopoverBox,
  popoverAbove,
} from "../../api/popoverAbove";
import { useDevices } from "../../hooks/useDevices";
import { useDismiss } from "../../hooks/useDismiss";
import { useVoiceStore } from "../../stores/voice";
import { ChevronIcon } from "../Icons";
import { CameraContent } from "./CameraContent";
import { MicContent } from "./MicContent";

const KIND = {
  audioinput: { label: "Choose microphone", title: "Microphone" },
  videoinput: { label: "Choose camera", title: "Camera" },
} as const;

// The caret beside the camera or the mic, in both bars, and the menu it
// opens: a titled panel listing the devices of that kind (DeviceOptions),
// with a way to check the one chosen: the camera's picture over the list
// (CameraContent), the mic's input level under it (MicContent). A pick
// switches and leaves the menu open, so the check shows the new device;
// both checks run only while the menu is open, since the content is
// mounted only then. Each menu ends with a link to the camera and
// microphone check (components/DeviceCheck), which closes the menu.
//
// The menu is fixed to the viewport above the caret, so the pill cannot
// clip it, and closes on Escape, a press or focus outside, a scroll
// outside it, or the caret again (useDismiss), so it and the volume
// panel are never open together. The bar fades when idle and the menu
// is inside it, so focus goes into the menu as it opens and the bar
// holds itself up while focus is inside it (StageBar). Closing hands
// focus back to the caret when it was in the menu.
//
// `named` puts the device in use in the caret's tooltip ("Microphone:
// …"), for the sidebar, which has no other place that names it; until
// the device is known it keeps the plain label.
export function DeviceMenu({
  kind,
  named = false,
}: {
  kind: "audioinput" | "videoinput";
  named?: boolean;
}) {
  const { label, title } = KIND[kind];
  const [open, setOpen] = useState(false);
  const connected = useVoiceStore((s) => s.connection?.status === "connected");
  const cameraOn = useVoiceStore((s) => s.cameraOn);
  // A camera's name needs its permission, which the call's camera or the
  // menu's preview gives: list again as either opens or closes.
  const { current } = useDevices(kind, named && connected, open || cameraOn);
  const tooltip =
    named && current?.label ? `${title}: ${deviceName(current.label)}` : label;
  // Where the menu goes, worked out from the caret as it opens.
  const [box, setBox] = useState<PopoverBox | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const caretRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  useEffect(() => {
    if (open) menuRef.current?.focus();
  }, [open]);

  const close = () => {
    if (menuRef.current?.contains(document.activeElement))
      caretRef.current?.focus();
    setOpen(false);
  };
  useDismiss(open, ref, close);
  // The link at the end of either menu: the menu closes first, so the
  // check's dialog hands focus back to the caret when it closes.
  const check = () => {
    close();
    openDeviceCheck();
  };

  return (
    <div ref={ref} className="caret-menu">
      <button
        type="button"
        className={`icon-button caret ${open ? "open" : ""}`}
        aria-label={label}
        title={tooltip}
        aria-haspopup="dialog"
        aria-expanded={open}
        ref={caretRef}
        onClick={() => {
          if (open) {
            close();
            return;
          }
          const anchor = caretRef.current?.getBoundingClientRect();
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
        <ChevronIcon />
      </button>
      {open && box && (
        <div
          ref={menuRef}
          className="device-menu popover"
          role="dialog"
          aria-labelledby={titleId}
          tabIndex={-1}
          style={box}
        >
          <h2 id={titleId} className="eyebrow device-menu-title">
            {title}
          </h2>
          {kind === "videoinput" ? (
            <CameraContent onCheck={check} />
          ) : (
            <MicContent onCheck={check} />
          )}
        </div>
      )}
    </div>
  );
}
