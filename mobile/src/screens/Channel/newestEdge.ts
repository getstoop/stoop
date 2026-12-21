import { atNewestEdge } from "./markable";

// Where an upside-down list is, as its last scroll event said: further
// from its newest edge than it follows a row from (`away`), or not. Held
// with the list it was said of (`mount`): a list mounted afresh starts at
// its newest edge, with no scroll event yet, so it is not away. Nothing
// else goes into it, so a list at its newest edge is never away.
export type Edge = { mount: string; away: boolean };

export const edgeAt = (mount: string, offset: number): Edge => ({ mount, away: !atNewestEdge(offset) });

export const isAway = (edge: Edge, mount: string): boolean => edge.mount === mount && edge.away;
