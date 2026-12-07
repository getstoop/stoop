import { useCallback, useEffect, useState } from "react";
import { useBlockedIds, useBlockedLoaded } from "../../../api/blocks";

const NOTHING: ReadonlySet<string> = new Set();

// Who the reader blocked, and which of their rows the reader opened in
// this list (core/blocks.ts). Held for the list, not in a row: a row
// unmounts when it leaves the window. In memory only, and gone with the
// list, which is mounted anew for each channel and each thread. Nobody
// is hidden in a direct message (hide false): one with someone blocked
// is not shown at all.
export function useBlockedRows(hide: boolean, rowIdPrefix: string) {
  const everyone = useBlockedIds();
  const loaded = useBlockedLoaded();
  const blocked = hide ? everyone : NOTHING;
  const [opened, setOpened] = useState(NOTHING);
  // The row Show or Hide just swapped, which takes the focus its button
  // had: the button went with the row it was on.
  const [swapped, setSwapped] = useState<string | null>(null);

  const set = useCallback((messageId: string, open: boolean) => {
    setOpened((was) => {
      const next = new Set(was);
      if (open) next.add(messageId);
      else next.delete(messageId);
      return next;
    });
    setSwapped(messageId);
  }, []);
  const show = useCallback((messageId: string) => set(messageId, true), [set]);
  const unshow = useCallback(
    (messageId: string) => set(messageId, false),
    [set],
  );

  useEffect(() => {
    if (!swapped) return;
    document
      .getElementById(`${rowIdPrefix}${swapped}`)
      ?.focus({ preventScroll: true });
    setSwapped(null);
  }, [swapped, rowIdPrefix]);

  return { blocked, opened, loaded: loaded || !hide, show, hide: unshow };
}
