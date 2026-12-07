import type { BlockedIds } from "@stoop/core/blocks";
import { useCallback, useRef, useState } from "react";
import { useBlockedIds, useBlockedLoadFailure, useBlockedPeople } from "./BlocksProvider";
import { listAnswered, NONE_OPENED, openedIn, type OpenedRows, withRow } from "./openedRows";

const NOBODY: BlockedIds = new Set();

// What a screen of messages draws by for the people the reader blocked
// (core/blocks.ts; the rows are core/grouping's): who they are, from the
// server's held block list, and which of their rows the reader opened
// here. The opened rows are held for the screen and not in a row, since
// a list's rows come and go as it scrolls; in memory only, for one
// channel or thread (`scope`), and gone when the screen shows another or
// is left. Nobody is hidden where `hide` is false (a direct message or a
// group conversation: one with someone blocked is not shown at all).
//
// `ready` is whether the rows can be drawn: not before the server's
// block list has answered, when a row by someone blocked would show for
// a moment. A load that failed is an answer (openedRows.ts
// listAnswered), and once a server has answered it stays answered here,
// so the rows do not go while a later load is out.
export function useBlockedRows(serverId: string, scope: string, hide: boolean) {
  const everyone = useBlockedIds(serverId);
  const people = useBlockedPeople(serverId);
  const failure = useBlockedLoadFailure(serverId);
  const answered = useRef<string | null>(null);
  if (listAnswered(people, failure)) answered.current = serverId;
  const ready = !hide || answered.current === serverId;

  const [held, setHeld] = useState<OpenedRows>({ scope, ids: NONE_OPENED });
  // Another channel or thread shown in place drops what was opened, so
  // coming back to the first starts with its placeholders.
  if (held.scope !== scope) setHeld({ scope, ids: NONE_OPENED });
  const opened = openedIn(held, scope);
  const show = useCallback((messageId: string) => setHeld((was) => withRow(was, scope, messageId, true)), [scope]);
  const unshow = useCallback((messageId: string) => setHeld((was) => withRow(was, scope, messageId, false)), [scope]);

  return { blocked: hide ? everyone : NOBODY, opened, ready, show, hide: unshow };
}
