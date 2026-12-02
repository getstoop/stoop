import type { CSSProperties } from "react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { SpacesAddIcon } from "./Icons";
import { Tooltip } from "./Tooltip";

const ITEM_HEIGHT = 34;
const GAP = 8;

// Fixed coordinates for the menu: beside the button, its top level with
// the button's, moved up when the bottom of the window is too close.
function menuPosition(anchor: DOMRect, items: number): CSSProperties {
  const height = items * ITEM_HEIGHT + 8;
  return {
    top: Math.max(GAP, Math.min(anchor.top, window.innerHeight - height - GAP)),
    left: anchor.right + GAP,
  };
}

// Add a space, the last button of the rail's list of spaces, as on the
// mobile app's rail: the Spaces icon with a plus inside an accent
// outline the size of a space's pill, so it reads as something to press
// and not as a space. It is the one way in to both joining and creating.
// An account that may create spaces gets a menu of the two; one that may
// not goes straight to joining. The menu is the kit's popover menu
// (surfaces.css), fixed beside the button and rendered on the body: at
// phone width the rail is a drawer under the channel sidebar's, and a
// menu inside it would be covered. It closes as the ⋮ menu does: Escape,
// a click outside, a scroll, or a pick.
export function AddSpaceButton({
  canCreate,
  onCreate,
  onJoin,
}: {
  canCreate: boolean;
  onCreate: () => void;
  onJoin: () => void;
}) {
  const [open, setOpen] = useState(false);
  // Where the button was when the menu opened.
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    const onClick = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        !menuRef.current?.contains(target) &&
        !buttonRef.current?.contains(target)
      )
        setOpen(false);
    };
    const onScroll = () => setOpen(false);
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onScroll);
    window.addEventListener("mousedown", onClick);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onScroll);
      window.removeEventListener("mousedown", onClick);
    };
  }, [open]);

  const items = [
    { label: "Create a space", onSelect: onCreate },
    { label: "Join with an invite", onSelect: onJoin },
  ];

  return (
    <>
      <Tooltip text="Add a space" side="right" describes={false}>
        <button
          type="button"
          className="space-pill add-space"
          aria-label="Add a space"
          aria-haspopup={canCreate ? "menu" : "dialog"}
          aria-expanded={canCreate ? open : undefined}
          ref={buttonRef}
          onClick={() => {
            if (!canCreate) {
              onJoin();
              return;
            }
            setAnchor(buttonRef.current?.getBoundingClientRect() ?? null);
            setOpen((was) => !was);
          }}
        >
          <SpacesAddIcon />
        </button>
      </Tooltip>
      {open &&
        anchor &&
        createPortal(
          <div
            ref={menuRef}
            className="dots-menu popover"
            role="menu"
            style={menuPosition(anchor, items.length)}
          >
            {items.map((item) => (
              <button
                key={item.label}
                type="button"
                role="menuitem"
                className="option"
                onClick={() => {
                  // The button takes focus first, so the prompt this opens
                  // hands it back there and not to an item that is gone.
                  buttonRef.current?.focus();
                  setOpen(false);
                  item.onSelect();
                }}
              >
                {item.label}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}
