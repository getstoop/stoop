import { type CSSProperties, useEffect, useRef, useState } from "react";
import { sendClientEvent } from "../../api/ws";
import { viewerColor } from "../../components/ChannelViewers";
import { memberName } from "../../core/members";
import type { Member } from "../../gen/stoop/chat/v1/member_pb";
import type { AppPointer } from "../../gen/stoop/realtime/v1/realtime_pb";
import { useChannelViews } from "../../stores/channelViews";
import { useConnectionStore } from "../../stores/connection";

type Point = Pick<AppPointer, "x" | "y" | "anchor" | "hidden">;
type Box = [number, number, number, number];
const hidden = { x: 0, y: 0, anchor: 0, hidden: true };
const buttons = "button,[role=button]";

// Same numbering as the sandbox. Native activities use buttons for tiles.
function nativePoint(stage: HTMLElement, e: PointerEvent): Point {
  const el = e.target instanceof Element ? e.target : null;
  if (!el || el.closest("input,textarea,select,[contenteditable]"))
    return hidden;
  const button = el.closest(buttons);
  const index = button
    ? Array.from(stage.querySelectorAll(buttons)).indexOf(button)
    : -1;
  const anchor = index >= 0 && index < 1023 ? 1025 + index : 0;
  const box = (anchor && button ? button : stage).getBoundingClientRect();
  return {
    anchor,
    hidden: false,
    x: Math.round(((e.clientX - box.left) * 10000) / box.width),
    y: Math.round(((e.clientY - box.top) * 10000) / box.height),
  };
}

function projectPoint(point: Point, [left, top, width, height]: Box) {
  return [left + (width * point.x) / 10000, top + (height * point.y) / 10000];
}

export function AppPointers({
  channelId,
  people,
  port,
}: {
  channelId: string;
  people: Member[];
  port: MessagePort | null;
}) {
  const layer = useRef<HTMLDivElement>(null);
  const me = useConnectionStore((s) => s.userId);
  const [points, setPoints] = useState<Record<string, AppPointer>>({});
  const [boxes, setBoxes] = useState<Record<number, Box>>({});
  const [size, setSize] = useState<Box>([0, 0, 0, 0]);

  useEffect(() => {
    const stage = layer.current?.parentElement;
    if (!stage) return;
    const resize = new ResizeObserver(() =>
      setSize([0, 0, stage.clientWidth, stage.clientHeight]),
    );
    resize.observe(stage);

    // Coalesce moves, preserving the final position even on a quick flick.
    let last = 0,
      timer = 0,
      shown = false;
    function report(p: Point) {
      window.clearTimeout(timer);
      const hide =
        !!p.hidden ||
        document.hidden ||
        !Number.isInteger(p.anchor) ||
        p.anchor < 0 ||
        p.anchor > 4095 ||
        !Number.isInteger(p.x) ||
        p.x < 0 ||
        p.x > 10000 ||
        !Number.isInteger(p.y) ||
        p.y < 0 ||
        p.y > 10000;
      if (hide && !shown) return;
      const wait = 75 - (performance.now() - last);
      if (!hide && wait > 0) {
        timer = window.setTimeout(() => report(p), wait);
        return;
      }
      last = performance.now();
      shown = !hide;
      const point = hide
        ? hidden
        : { x: p.x, y: p.y, anchor: p.anchor, hidden: false };
      sendClientEvent({
        payload: { case: "appPointer", value: { channelId, ...point } },
      });
    }
    const leave = () => report(hidden);
    const move = (e: PointerEvent) => {
      if (e.isPrimary && e.isTrusted) report(nativePoint(stage, e));
    };
    const message = ({ data }: MessageEvent) => {
      if (data?.op === "point") report(data);
    };
    if (port) {
      port.addEventListener("message", message);
      port.postMessage({ op: "track", enabled: true });
    } else {
      stage.addEventListener("pointermove", move);
      stage.addEventListener("pointerdown", move);
    }
    stage.addEventListener("pointerleave", leave);
    stage.addEventListener("pointercancel", leave);
    document.addEventListener("visibilitychange", leave);

    const timers = new Map<string, number>();
    const remove = (id: string) => {
      clearTimeout(timers.get(id));
      timers.delete(id);
      setPoints((previous) => {
        const next = { ...previous };
        delete next[id];
        return next;
      });
    };
    const receive = (event: Event) => {
      const p = (event as CustomEvent<AppPointer>).detail;
      const id = p.userId;
      if (
        p.channelId !== channelId ||
        id === me ||
        useChannelViews.getState().byUser[id]?.channelId !== channelId
      )
        return;
      clearTimeout(timers.get(id));
      if (p.hidden) {
        remove(id);
        return;
      }
      setPoints((prev) => ({ ...prev, [id]: p }));
      timers.set(
        id,
        window.setTimeout(() => remove(id), 5000),
      );
    };
    // A quick return to the same channel should never resurrect the old point.
    const unsubscribe = useChannelViews.subscribe(({ byUser }) => {
      for (const id of timers.keys()) {
        if (byUser[id]?.channelId !== channelId) remove(id);
      }
    });
    window.addEventListener("app-pointer", receive);
    return () => {
      leave();
      unsubscribe();
      resize.disconnect();
      port?.postMessage({ op: "track", enabled: false });
      port?.removeEventListener("message", message);
      stage.removeEventListener("pointermove", move);
      stage.removeEventListener("pointerdown", move);
      stage.removeEventListener("pointerleave", leave);
      stage.removeEventListener("pointercancel", leave);
      document.removeEventListener("visibilitychange", leave);
      window.removeEventListener("app-pointer", receive);
      for (const t of timers.values()) clearTimeout(t);
    };
  }, [channelId, me, port]);

  // Measure only surfaces that have active pointers. Chat resizing, local
  // scrolling and responsive layouts can all move them independently.
  const anchors = Array.from(
    new Set(
      Object.values(points)
        .map((p) => p.anchor)
        .filter(Boolean),
    ),
  )
    .sort()
    .join(",");
  useEffect(() => {
    const stage = layer.current?.parentElement;
    if (!stage || !anchors) return;
    const ids = anchors.split(",").map(Number);
    function update(anchor: number, box?: Box) {
      if (!ids.includes(anchor)) return;
      setBoxes((prev) => {
        const before = prev[anchor];
        if (before?.join() === box?.join()) return prev;
        const next = { ...prev };
        if (box) next[anchor] = box;
        else delete next[anchor];
        return next;
      });
    }
    const message = ({ data }: MessageEvent) => {
      if (data?.op !== "bounds") return;
      const b = data.box;
      update(
        data.anchor,
        Array.isArray(b) && b.length === 4 && b.every(Number.isFinite)
          ? (b as Box)
          : undefined,
      );
    };
    const measure = () => {
      if (document.hidden) return;
      if (port) {
        for (const anchor of ids) port.postMessage({ op: "measure", anchor });
      } else {
        const root = stage.getBoundingClientRect();
        const all = stage.querySelectorAll(buttons);
        for (const anchor of ids) {
          const b = all[anchor - 1025]?.getBoundingClientRect();
          update(
            anchor,
            b && [b.left - root.left, b.top - root.top, b.width, b.height],
          );
        }
      }
    };
    port?.addEventListener("message", message);
    measure();
    const interval = window.setInterval(measure, 120);
    return () => {
      window.clearInterval(interval);
      port?.removeEventListener("message", message);
    };
  }, [anchors, port]);

  return (
    <div className="app-pointers" aria-hidden="true" ref={layer}>
      {people.map((person) => {
        const p = points[person.userId];
        if (!p) return null;
        const box = p.anchor ? boxes[p.anchor] : size;
        if (!box?.[2] || !box[3]) return null;
        const [x, y] = projectPoint(p, box);
        if (x < 0 || y < 0 || x > size[2] || y > size[3]) return null;
        return (
          <div
            key={person.userId}
            className="app-pointer"
            data-left={x > size[2] - 150}
            data-above={y > size[3] - 54}
            style={
              {
                left: x,
                top: y,
                "--viewer": viewerColor(person.userId),
              } as CSSProperties
            }
          >
            <svg width="22" height="25" viewBox="0 0 22 25" aria-hidden="true">
              <path
                d="M1 1L20 15L11 16L6 23Z"
                fill="currentColor"
                stroke="#24202b"
                strokeWidth="1.6"
                strokeLinejoin="round"
              />
            </svg>
            <span>{memberName(person)}</span>
          </div>
        );
      })}
    </div>
  );
}
