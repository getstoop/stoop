import type { CSSProperties } from "react";
import { useEffect, useRef, useState } from "react";
import { DotsIcon } from "./Icons";
import { Tooltip } from "./Tooltip";

export type MenuItem = {
  label: string;
  // May return a promise; see done.
  onSelect: () => unknown;
  // Shown in place of the label for a moment before the menu closes, once
  // onSelect resolves to anything but false: "Copied!" for an action with
  // nothing else on screen to show it worked.
  done?: string;
  danger?: boolean;
  title?: string;
  // Shown, greyed, and inert: an item that says why it can't be picked.
  disabled?: boolean;
  // A short word at the end of the row, for why it can't be picked yet
  // ("Confirm first").
  hint?: string;
};

const MIN_WIDTH = 180;
const ITEM_HEIGHT = 34;
const DONE_MS = 900;

// Fixed coordinates for the menu: right-aligned under the button, or
// above it when the bottom of the window is too close. It is pinned by
// its right edge and grows leftwards, so a label wider than MIN_WIDTH
// widens the menu instead of running out of it.
function menuPosition(anchor: DOMRect, items: number): CSSProperties {
  const height = items * ITEM_HEIGHT + 8;
  const right = Math.max(8, window.innerWidth - anchor.right);
  const below = anchor.bottom + 4;
  const top =
    below + height > window.innerHeight - 8 ? anchor.top - height - 4 : below;
  return {
    top,
    right,
    minWidth: MIN_WIDTH,
    maxWidth: window.innerWidth - right - 8,
  };
}

// A ⋮ button that opens a list of actions (the kit's popover menu; styles
// in surfaces.css). Opened on click, closed by Escape, a click outside, a
// scroll, or picking an item. The menu is fixed to the viewport so a
// scrolling parent can't clip it. Features style the wrapper through
// className — the channel row reveals its button on hover.
export function DotsMenu({
  label,
  items,
  className = "",
  tip,
  tipSide,
}: {
  // Accessible name for the button, e.g. "Options for #general".
  label: string;
  items: MenuItem[];
  className?: string;
  // A tooltip on the button, e.g. "More"; none when left out.
  tip?: string;
  tipSide?: "top" | "right" | "bottom" | "left";
}) {
  const [open, setOpen] = useState(false);
  // The item showing its done label, while the menu waits to close.
  const [doneLabel, setDoneLabel] = useState<string | null>(null);
  // Where the button was when the menu opened.
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!doneLabel) return;
    const id = setTimeout(() => {
      setOpen(false);
      setDoneLabel(null);
    }, DONE_MS);
    return () => clearTimeout(id);
  }, [doneLabel]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node))
        setOpen(false);
    };
    // A scroll that moves the button would leave the menu floating away
    // from its row. One that doesn't is let be: a scroll event lands a
    // frame after its scroll, so the one that brought the button into view
    // just before the click would otherwise close the menu it opened.
    const opened = buttonRef.current?.getBoundingClientRect();
    const onScroll = () => {
      const now = buttonRef.current?.getBoundingClientRect();
      if (
        !opened ||
        !now ||
        Math.abs(now.top - opened.top) > 1 ||
        Math.abs(now.left - opened.left) > 1
      ) {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    const id = setTimeout(() => window.addEventListener("mousedown", onClick));
    return () => {
      clearTimeout(id);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("mousedown", onClick);
    };
  }, [open]);

  return (
    <div
      ref={ref}
      className={`dots-menu-anchor ${open ? "open" : ""} ${className}`}
    >
      <Tooltip text={open ? undefined : tip} side={tipSide} describes={false}>
        <button
          type="button"
          className="icon-button dots-menu-button"
          aria-label={label}
          aria-haspopup="menu"
          aria-expanded={open}
          ref={buttonRef}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setAnchor(buttonRef.current?.getBoundingClientRect() ?? null);
            // During a done label the menu is on its way out: a click
            // brings it back fresh rather than finishing the close.
            setOpen((o) => !o || doneLabel !== null);
            setDoneLabel(null);
          }}
        >
          <DotsIcon />
        </button>
      </Tooltip>
      {open && anchor && (
        <div
          className="dots-menu popover"
          role="menu"
          style={menuPosition(anchor, items.length)}
        >
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              className={[
                "option",
                item.danger && "danger",
                item.hint && "with-hint",
              ]
                .filter(Boolean)
                .join(" ")}
              title={item.title}
              aria-disabled={item.disabled || undefined}
              onClick={async () => {
                if (item.disabled || doneLabel) return;
                if (!item.done) {
                  setOpen(false);
                  item.onSelect();
                  return;
                }
                if ((await item.onSelect()) === false) setOpen(false);
                else setDoneLabel(item.label);
              }}
            >
              {item.hint ? (
                <>
                  {/* Its own box, so a clipped label keeps its dots. */}
                  <span className="dots-menu-label">
                    {doneLabel === item.label ? item.done : item.label}
                  </span>
                  {/* Read as "Make admin, Confirm first". */}
                  <span className="visually-hidden">, </span>
                  <span className="dots-menu-hint">{item.hint}</span>
                </>
              ) : doneLabel === item.label ? (
                item.done
              ) : (
                item.label
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
