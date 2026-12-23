import { useEffect, useState } from "react";
import { useMe, useMembers } from "../../api/queries";
import type { StudioChanged } from "../../gen/stoop/realtime/v1/realtime_pb";

export function Pointers({ spaceId }: { spaceId: string }) {
  const { data: me } = useMe();
  const { data: members } = useMembers(spaceId);
  const [points, setPoints] = useState<Record<string, StudioChanged>>({});
  useEffect(() => {
    const timers = new Map<string, number>();
    const received = (event: Event) => {
      const c = (event as CustomEvent<StudioChanged>).detail;
      const id = c.cursorUser;
      if (c.spaceId !== spaceId || me?.id === id) return;
      setPoints((prev) => ({ ...prev, [id]: c }));
      clearTimeout(timers.get(id));
      timers.set(
        id,
        window.setTimeout(() => {
          setPoints((prev) => {
            const next = { ...prev };
            delete next[id];
            return next;
          });
          timers.delete(id);
        }, 3500),
      );
    };
    window.addEventListener("studio-pointer", received);
    return () => {
      window.removeEventListener("studio-pointer", received);
      for (const t of timers.values()) clearTimeout(t);
    };
  }, [spaceId, me?.id]);
  return (
    <>
      {Object.values(points).map((p) => (
        <div
          key={p.cursorUser}
          className="studio-pointer"
          style={{ left: `${p.x / 12}%`, top: `${p.y / 7.2}%` }}
        >
          <svg width="22" height="24" aria-hidden="true">
            <path
              d="M1 1L20 15 11 16 6 22Z"
              fill="currentColor"
              stroke="white"
              strokeWidth="2"
            />
          </svg>
          <span>
            {members?.find((m) => m.userId === p.cursorUser)?.username}
          </span>
        </div>
      ))}
    </>
  );
}
