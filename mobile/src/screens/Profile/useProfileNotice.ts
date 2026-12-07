import { useCallback, useEffect, useRef, useState } from "react";

export type Notice = { text: string; done?: boolean };

const NOTICE_MS = 4000;

// A line the profile shows for a few seconds (ProfileNotice), the way
// the channel does its notice: it needs no alert, so it can be said
// while a sheet is still on its way out.
export function useProfileNotice() {
  const [notice, setNotice] = useState<Notice | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const show = useCallback((next: Notice) => {
    if (timer.current) clearTimeout(timer.current);
    setNotice(next);
    timer.current = setTimeout(() => setNotice(null), NOTICE_MS);
  }, []);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  return { notice, show };
}
