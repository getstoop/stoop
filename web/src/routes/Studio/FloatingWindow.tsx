import { type CSSProperties, type PointerEvent, useRef, useState } from "react";
import type { Activity, Frame } from "../../api/studio";
import { ActivityBody } from "./ActivityBody";
import { AppFrame } from "./AppFrame";
import { Badge, Mark } from "./Art";

const clamp = (n: number, low: number, high: number) =>
  Math.round(Math.min(high, Math.max(low, n)));

export function FloatingWindow({
  spaceId,
  item,
  preview,
  previewApp,
  presence,
  expanded,
  front,
  activate,
  move,
  play,
  collapse,
  zoom,
  edit,
}: {
  spaceId: string;
  item: Activity;
  preview: boolean;
  previewApp: boolean;
  presence?: string[];
  expanded: boolean;
  front: boolean;
  activate: () => void;
  move: (f: Frame) => Promise<boolean>;
  play: (control: string, input?: string) => Promise<boolean>;
  collapse: () => void;
  zoom: () => void;
  edit: () => void;
}) {
  const [temp, setTemp] = useState<Frame>();
  const [busy, setBusy] = useState(false);
  // The classic desktop mounts several windows at once. Start each app
  // on first selection and keep its local state when focus moves away.
  const [opened, setOpened] = useState(false);
  const selected = preview ? previewApp : front || expanded;
  if (selected && !opened) setOpened(true);
  const frame = useRef<HTMLDivElement>(null);
  const drag = useRef<{
    x: number;
    y: number;
    dx: number;
    dy: number;
    size: boolean;
    from: Frame;
  } | null>(null);
  function start(e: PointerEvent<HTMLElement>, size = false) {
    if (
      preview ||
      e.button !== 0 ||
      expanded ||
      !frame.current ||
      window.matchMedia("(max-width: 760px)").matches
    )
      return;
    const box = frame.current.parentElement?.getBoundingClientRect();
    if (!box) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = {
      x: e.clientX,
      y: e.clientY,
      dx: 1200 / box.width,
      dy: 720 / box.height,
      size,
      from: item,
    };
  }
  function change(e: PointerEvent) {
    if (!drag.current) return;
    const { dx, dy, x, y, size, from: f } = drag.current;
    const a = (e.clientX - x) * dx,
      b = (e.clientY - y) * dy;
    const result = { x: f.x, y: f.y, w: f.w, h: f.h, hidden: false };
    if (size) {
      result.w = clamp(f.w + a, 240, 1200 - f.x);
      result.h = clamp(f.h + b, 140, 720 - f.y);
    } else {
      result.x = clamp(f.x + a, 0, 1200 - f.w);
      result.y = clamp(f.y + b, 0, 720 - f.h);
    }
    setTemp(result);
  }
  async function finish() {
    if (!drag.current) return;
    drag.current = null;
    if (
      temp &&
      (temp.x !== item.x ||
        temp.y !== item.y ||
        temp.w !== item.w ||
        temp.h !== item.h)
    )
      await move(temp);
    setTemp(undefined);
  }
  async function act(control: string, input?: string) {
    if (busy) return false;
    setBusy(true);
    try {
      return await play(control, input);
    } finally {
      setBusy(false);
    }
  }
  const f = temp || item;
  return (
    <div
      className="studio-window"
      ref={frame}
      data-kind={item.id}
      data-front={front}
      data-expanded={expanded}
      onPointerDownCapture={activate}
      onFocusCapture={activate}
      style={
        {
          "--wx": `${f.x / 12}%`,
          "--wy": `${f.y / 7.2}%`,
          "--ww": `${f.w / 12}%`,
          "--wh": `${f.h / 7.2}%`,
        } as CSSProperties
      }
    >
      <header className="win-top" inert={preview}>
        <button
          type="button"
          aria-label={`Move ${item.title} with arrows, hold Shift to resize`}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              zoom();
              return;
            }
            if (expanded || !e.key.startsWith("Arrow")) return;
            e.preventDefault();
            const x =
              e.key === "ArrowLeft" ? -18 : e.key === "ArrowRight" ? 18 : 0;
            const y =
              e.key === "ArrowUp" ? -18 : e.key === "ArrowDown" ? 18 : 0;
            const { w, h } = item;
            void move(
              e.shiftKey
                ? {
                    ...item,
                    w: clamp(w + x, 240, 1200 - item.x),
                    h: clamp(h + y, 140, 720 - item.y),
                  }
                : {
                    ...item,
                    x: clamp(item.x + x, 0, 1200 - w),
                    y: clamp(item.y + y, 0, 720 - h),
                  },
            );
          }}
          className="win-handle"
          onPointerDown={(e) => start(e)}
          onPointerMove={change}
          onPointerUp={finish}
          onPointerCancel={() => {
            drag.current = null;
            setTemp(undefined);
          }}
          onDoubleClick={zoom}
        >
          <Badge id={item.id} />
          <strong>{item.title}</strong>
          <i />
        </button>
        <button
          type="button"
          title="Edit activity and rules"
          aria-label={`Edit ${item.title}`}
          onClick={edit}
        >
          <Mark name="pen" />
        </button>
        <button
          type="button"
          title="Minimize for me"
          aria-label={`Minimize ${item.title}`}
          onClick={collapse}
        >
          <Mark name="down" />
        </button>
        <button
          type="button"
          title={expanded ? "Back to desktop" : "Expand"}
          aria-label={`${expanded ? "Restore" : "Expand"} ${item.title}`}
          onClick={zoom}
        >
          <Mark name={expanded ? "shrink" : "expand"} />
        </button>
      </header>
      <section className="win-content" aria-label={item.title}>
        {!item.app ? (
          <ActivityBody item={item} act={act} busy={busy} />
        ) : opened ? (
          <AppFrame
            spaceId={spaceId}
            key={item.app.version}
            title={item.title}
            app={item.app}
            presence={presence || []}
            play={play}
            activate={activate}
          />
        ) : (
          <div className="app-start">
            <button
              type="button"
              className="studio-cta"
              onClick={activate}
              disabled={preview}
            >
              Open {item.title}
            </button>
          </div>
        )}
      </section>
      {!expanded && !preview && (
        <div
          className="win-resize"
          aria-hidden="true"
          onPointerDown={(e) => start(e, true)}
          onPointerMove={change}
          onPointerUp={finish}
          onPointerCancel={() => {
            drag.current = null;
            setTemp(undefined);
          }}
        />
      )}
    </div>
  );
}
