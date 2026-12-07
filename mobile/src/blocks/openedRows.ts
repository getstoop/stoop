// What a screen of messages holds about the rows by blocked people
// (useBlockedRows): which of them the reader opened, and whether the
// server's block list has answered yet. Pure, so the rules can be tested.

// The rows opened on one screen, with the channel or thread they were
// opened in (`scope`): a screen that shows another in place starts with
// none.
export type OpenedRows = { scope: string; ids: ReadonlySet<string> };

export const NONE_OPENED: ReadonlySet<string> = new Set();

// The rows opened in the scope shown. The same set until one changes.
export function openedIn(held: OpenedRows, scope: string): ReadonlySet<string> {
  return held.scope === scope ? held.ids : NONE_OPENED;
}

// A row opened (Show) or put back (Hide message) in a scope. What was
// held for another scope is dropped; what is held already is kept as it
// is, the same object.
export function withRow(held: OpenedRows, scope: string, messageId: string, open: boolean): OpenedRows {
  const ids = openedIn(held, scope);
  if (ids.has(messageId) === open) return held.scope === scope ? held : { scope, ids };
  const next = new Set(ids);
  if (open) next.add(messageId);
  else next.delete(messageId);
  return { scope, ids: next };
}

// Whether a server's block list has answered: its rows are held, or its
// latest load failed. A failed load counts, so that a server whose list
// can't be read still shows its messages, with nobody hidden but the
// people blocked in the app meanwhile.
export function listAnswered(people: readonly unknown[] | undefined, failure: unknown): boolean {
  return people !== undefined || failure !== undefined;
}
