import { useEffect, useRef, useState } from "react";
import { switchRecordingMic } from "../../api/recording";
import { listDevices } from "../../api/voice";
import { CheckIcon } from "../Icons";
import { Tooltip } from "../Tooltip";
import { MicIcon } from "../VoiceIcons";

// The microphone button at the left of the recording strip: a menu of
// the inputs on offer, the one in use ticked. A pick switches at once,
// without stopping the recording, and is remembered. Not drawn with one
// input or none, where there is nothing to choose. The list follows
// devices plugged in or unplugged. Closed by Escape, a press outside it,
// or a pick, as the composer's plus menu is.
export function MicMenu({ deviceId }: { deviceId?: string }) {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let cancelled = false;
    const refresh = () => {
      listDevices("audioinput")
        .then((list) => {
          if (!cancelled) setDevices(list);
        })
        .catch(() => {});
    };
    refresh();
    navigator.mediaDevices?.addEventListener("devicechange", refresh);
    return () => {
      cancelled = true;
      navigator.mediaDevices?.removeEventListener("devicechange", refresh);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // Spent here: it does not also close the side panel.
      event.stopPropagation();
      setOpen(false);
      buttonRef.current?.focus();
    };
    const onDown = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("mousedown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("mousedown", onDown);
    };
  }, [open]);

  if (devices.length < 2) return null;
  // The browser's default input goes by its own id, so the one in use
  // may match nothing listed: the first is then the one ticked.
  const active =
    devices.find((device) => device.deviceId === deviceId) ?? devices[0];
  return (
    <div ref={ref} className="recorder-mic-anchor">
      <Tooltip text="Microphone" describes={false}>
        <button
          type="button"
          ref={buttonRef}
          className="icon-button recorder-mic"
          aria-label="Microphone"
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((shown) => !shown)}
        >
          <MicIcon />
        </button>
      </Tooltip>
      {open && (
        <div
          className="recorder-mic-menu popover"
          role="menu"
          aria-label="Microphone"
        >
          {devices.map((device, index) => (
            <button
              key={device.deviceId}
              type="button"
              role="menuitemradio"
              aria-checked={device === active}
              className="option"
              onClick={() => {
                setOpen(false);
                buttonRef.current?.focus();
                if (device !== active) switchRecordingMic(device.deviceId);
              }}
            >
              <span className="recorder-mic-tick">
                {device === active && <CheckIcon />}
              </span>
              <span className="recorder-mic-name">
                {device.label || `Microphone ${index + 1}`}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
