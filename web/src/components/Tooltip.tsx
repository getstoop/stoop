import {
  cloneElement,
  type FocusEvent,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

// How long a mouse rests on the anchor before the tooltip appears.
const DELAY = 350;
// Space between the tooltip and both its anchor and the window's edge.
const GAP = 8;

type Side = "top" | "right" | "bottom" | "left";
type Point = { top: number; left: number };
type Area = { top: number; bottom: number; left: number; right: number };

// The window, or the part of it the anchor's nearest scrolling ancestor
// shows.
function areaOf(el: Element, inScroller: boolean): Area {
  const area = {
    top: 0,
    bottom: window.innerHeight,
    left: 0,
    right: window.innerWidth,
  };
  if (!inScroller) return area;
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (!/auto|scroll/.test(getComputedStyle(p).overflowY)) continue;
    const r = p.getBoundingClientRect();
    return {
      top: Math.max(area.top, r.top),
      bottom: Math.min(area.bottom, r.bottom),
      left: Math.max(area.left, r.left),
      right: Math.min(area.right, r.right),
    };
  }
  return area;
}

// What Tooltip reads off its child and puts back, chained ahead of
// whatever the child already had.
type AnchorProps = {
  "aria-describedby"?: string;
  onPointerEnter?: (e: PointerEvent<Element>) => void;
  onPointerLeave?: (e: PointerEvent<Element>) => void;
  onPointerDown?: (e: PointerEvent<Element>) => void;
  onFocus?: (e: FocusEvent<Element>) => void;
  onBlur?: (e: FocusEvent<Element>) => void;
};

const OPPOSITE: Record<Side, Side> = {
  top: "bottom",
  bottom: "top",
  left: "right",
  right: "left",
};

const clamp = (v: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(v, Math.max(lo, hi)));

// Fixed coordinates on the asked-for side of the anchor, flipped to the
// opposite side when this one has no room in `area`, then clamped inside
// the window.
function place(anchor: DOMRect, tip: DOMRect, want: Side, area: Area): Point {
  const room: Record<Side, number> = {
    top: anchor.top - area.top,
    bottom: area.bottom - anchor.bottom,
    left: anchor.left - area.left,
    right: area.right - anchor.right,
  };
  const depth =
    (want === "top" || want === "bottom" ? tip.height : tip.width) + GAP;
  const side =
    room[want] < depth && room[OPPOSITE[want]] >= depth ? OPPOSITE[want] : want;

  const midY = anchor.top + (anchor.height - tip.height) / 2;
  const midX = anchor.left + (anchor.width - tip.width) / 2;
  let raw: Point;
  switch (side) {
    case "top":
      raw = { top: anchor.top - tip.height - GAP, left: midX };
      break;
    case "bottom":
      raw = { top: anchor.bottom + GAP, left: midX };
      break;
    case "left":
      raw = { top: midY, left: anchor.left - tip.width - GAP };
      break;
    default:
      raw = { top: midY, left: anchor.right + GAP };
  }
  return {
    top: clamp(raw.top, GAP, window.innerHeight - tip.height - GAP),
    left: clamp(raw.left, GAP, window.innerWidth - tip.width - GAP),
  };
}

// A hover/focus tooltip for one control (the kit's; styles in
// surfaces.css). It adds no wrapper: the handlers and aria-describedby go
// on the child, and the panel is a fixed sibling, which is out of flow
// even inside a flex row and can't be clipped by a scrolling parent.
// Opened by a mouse resting on the anchor or by keyboard focus, closed by
// leaving, Escape, a press, a scroll or a resize. Touch never opens one,
// so a phone still gets the control's own label and nothing else.
// An empty `text` renders the child alone: pass an optional value
// straight through rather than branching at the call site.
export function Tooltip({
  text,
  detail,
  figure,
  side = "top",
  inScroller = false,
  describes = true,
  reshow = false,
  children,
}: {
  text?: string;
  // Whether the tip is given to the anchor as its description. Off when
  // the anchor's name already says the same words (an icon button whose
  // aria-label is the tip), so a screen reader does not say them twice.
  describes?: boolean;
  // A second, quieter line under the first — a description under a name.
  // Several are one line each.
  detail?: string | readonly string[];
  // Something to show above the words, as an emoji's large picture above
  // its name.
  figure?: ReactNode;
  // Whether a change of `text` under the mouse or focus opens the tip
  // again with the new words, though the press that caused it closed it:
  // Copy link turning to Copied!. Off, new words wait for the next hover.
  reshow?: boolean;
  side?: Side;
  // Whether the side flips when the tip would leave the anchor's nearest
  // scrolling ancestor, not only the window: a reaction's tip goes below
  // it unless it would cover the composer under the message list.
  inScroller?: boolean;
  children: ReactElement<AnchorProps>;
}) {
  // Where the anchor was when the tooltip opened, and the area it may
  // take; null while closed.
  const [anchor, setAnchor] = useState<{ rect: DOMRect; area: Area } | null>(
    null,
  );
  const opened = useCallback(
    (el: Element) =>
      setAnchor({
        rect: el.getBoundingClientRect(),
        area: areaOf(el, inScroller),
      }),
    [inScroller],
  );
  const [at, setAt] = useState<Point | null>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const id = useId();
  const open = anchor !== null;

  const hide = useCallback(() => {
    clearTimeout(timer.current);
    setAnchor(null);
    setAt(null);
  }, []);
  // The anchor under the mouse or holding focus; null once left.
  const target = useRef<Element | null>(null);
  const shownText = useRef(text);
  const show = (el: Element, delay: number) => {
    target.current = el;
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => opened(el), delay);
  };

  useEffect(() => () => clearTimeout(timer.current), []);

  // With `reshow`, new words on an anchor still pointed at are shown and
  // placed afresh. Never on an anchor that has left the page.
  useEffect(() => {
    if (text === shownText.current) return;
    shownText.current = text;
    // Without words the child renders bare and can't report leaving, so
    // the tip closes here and waits to be pointed at again.
    if (!text) {
      target.current = null;
      hide();
      return;
    }
    if (!reshow || !target.current?.isConnected) return;
    clearTimeout(timer.current);
    opened(target.current);
  }, [text, reshow, hide, opened]);

  useEffect(() => {
    if (!open) return;
    // Dismissed, not just closed by a press: new words stay away until
    // the anchor is pointed at again.
    const dismiss = () => {
      target.current = null;
      hide();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") dismiss();
    };
    // A scroll or resize anywhere would leave it floating away from its
    // anchor, and the rect it was placed from is already stale.
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", dismiss, true);
    window.addEventListener("resize", dismiss);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("resize", dismiss);
    };
  }, [open, hide]);

  // Measured once it has rendered: its size decides the side and the clamp.
  useLayoutEffect(() => {
    if (!anchor || !tipRef.current) return;
    setAt(
      place(
        anchor.rect,
        tipRef.current.getBoundingClientRect(),
        side,
        anchor.area,
      ),
    );
  }, [anchor, side]);

  if (!text) return children;

  const own = children.props;
  const describedBy = [own["aria-describedby"], open && describes ? id : null]
    .filter(Boolean)
    .join(" ");
  const anchored = cloneElement(children, {
    "aria-describedby": describedBy || undefined,
    onPointerEnter: (e: PointerEvent<Element>) => {
      own.onPointerEnter?.(e);
      if (e.pointerType === "mouse") show(e.currentTarget, DELAY);
    },
    onPointerLeave: (e: PointerEvent<Element>) => {
      own.onPointerLeave?.(e);
      target.current = null;
      hide();
    },
    onPointerDown: (e: PointerEvent<Element>) => {
      own.onPointerDown?.(e);
      hide();
    },
    onFocus: (e: FocusEvent<Element>) => {
      own.onFocus?.(e);
      if (e.currentTarget.matches(":focus-visible")) show(e.currentTarget, 0);
    },
    onBlur: (e: FocusEvent<Element>) => {
      own.onBlur?.(e);
      target.current = null;
      hide();
    },
  });

  return (
    <>
      {anchored}
      {open && (
        <div
          ref={tipRef}
          id={id}
          role="tooltip"
          // Rendered before it can be measured, so hidden for that frame.
          className={at ? "tooltip popover" : "tooltip popover unplaced"}
          style={at ?? undefined}
        >
          {figure}
          <span>{text}</span>
          {(typeof detail === "string" ? [detail] : (detail ?? []))
            .filter(Boolean)
            .map((line) => (
              <span key={line} className="tooltip-detail">
                {line}
              </span>
            ))}
        </div>
      )}
    </>
  );
}
