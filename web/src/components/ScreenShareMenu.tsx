import type { CSSProperties } from "react";
import { useEffect, useRef, useState } from "react";
import {
  SCREEN_SHARE_MODE_ORDER,
  SCREEN_SHARE_MODES,
  useScreenShareModeStore,
} from "../api/screenShareMode";
import { toggleScreenShare } from "../api/voice";
import { useDismiss } from "../hooks/useDismiss";
import { useVoiceStore } from "../stores/voice";
import { ChevronIcon } from "./Icons";
import { ScreenIcon } from "./VoiceIcons";

// The share button and the caret beside it that picks how the share is
// tuned: Detail for text, Motion for games and video (api/
// screenShareMode.ts). The button shares at once in the last mode used;
// the caret only opens the menu. A mode picked while sharing applies to
// the next share, and the menu says so.
//
// The menu behaves as the devices panel does (VoiceDevices): fixed to the
// viewport above the caret, closed by Escape, a click outside or a
// scroll, and focus goes into it as it opens so the stage bar, which
// fades when idle, holds itself up while it is open.

const WIDTH = 240;
const GAP = 6;

function menuPosition(anchor: DOMRect): CSSProperties {
  const left = Math.min(
    Math.max(8, anchor.left + anchor.width / 2 - WIDTH / 2),
    window.innerWidth - WIDTH - 8,
  );
  return { left, bottom: window.innerHeight - anchor.top + GAP, width: WIDTH };
}

export function ScreenShareMenu() {
  const screenOn = useVoiceStore((s) => s.screenOn);
  const connected = useVoiceStore((s) => s.connection?.status === "connected");
  const mode = useScreenShareModeStore((s) => s.mode);
  const setMode = useScreenShareModeStore((s) => s.setMode);
  const [open, setOpen] = useState(false);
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

  const label = screenOn ? "Stop sharing" : "Share your screen";
  return (
    <div ref={ref} className="screen-share-anchor">
      <button
        type="button"
        className={`icon-button video ${screenOn ? "live" : ""}`}
        aria-pressed={screenOn}
        aria-label={label}
        title={label}
        disabled={!connected}
        onClick={() => toggleScreenShare()}
      >
        <ScreenIcon off={!screenOn} />
      </button>
      <button
        type="button"
        className={`icon-button screen-share-caret ${open ? "open" : ""}`}
        aria-label="Screen share mode"
        title="Screen share mode"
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
          className="screen-share-menu popover"
          role="dialog"
          aria-label="Screen share mode"
          tabIndex={-1}
          style={menuPosition(anchor)}
        >
          {SCREEN_SHARE_MODE_ORDER.map((id) => (
            <button
              key={id}
              type="button"
              className="option"
              aria-pressed={mode === id}
              onClick={() => {
                setMode(id);
                close();
              }}
            >
              <span className="screen-share-mark" aria-hidden="true">
                {mode === id ? "•" : ""}
              </span>
              <span>{SCREEN_SHARE_MODES[id].label}</span>
              <span className="muted small">{SCREEN_SHARE_MODES[id].hint}</span>
            </button>
          ))}
          {screenOn && (
            <p className="muted small screen-share-note">
              Applies the next time you share. Stop and share again to switch
              now.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
