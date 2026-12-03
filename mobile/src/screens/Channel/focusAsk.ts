// An ask to open the channel at a message, as its route gives it: the
// log it is asked of, the message (`focus`), and, where the asker sends
// one, which ask this is (`focusAt`, the pins list's, new on every tap).
export type FocusAsk = { engine: object; id: string; at?: string };

// Whether the channel has gone to this ask already. The route's params
// stay as they are once given, so the screen jumps once per ask and not
// on every render: again for another message, for another log (the
// channel reopened), or for the same message asked for anew.
export function sameAsk(last: FocusAsk | null, next: FocusAsk): boolean {
  return !!last && last.engine === next.engine && last.id === next.id && last.at === next.at;
}
