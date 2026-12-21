import { atNewestEdge } from "../Channel/markable";

// Whether the thread's list is at its newest edge, following new replies
// (markable.ts), as what happens to the list moves it (useAtNewest.ts
// carries it out). Pure, so the order of things can be tested.
//
// Before the opening lands the list sits at its newest edge, above which
// the "New" line it is about to land on may be: it is not at its newest
// until the landing is made, at once when the opening stays at the edge
// (`waiting` false), else on the scroll the landing made, or once a
// moment has passed with none (the list was there already). Then it is
// while the list is no further from the edge than it follows a reply
// from.
export type Edge = { landed: boolean; waiting: boolean; away: boolean };

export const NOT_LANDED: Edge = { landed: false, waiting: false, away: false };

export type EdgeEvent =
  // The opening landed, scrolling the list to a row or not.
  | { type: "land"; scrolls: boolean }
  // The moment the landing waits for its scroll has passed.
  | { type: "settle" }
  // The list scrolled, to this contentOffset.y.
  | { type: "scrolled"; offset: number };

export function edgeAfter(edge: Edge, event: EdgeEvent): Edge {
  switch (event.type) {
    case "land":
      return event.scrolls ? { ...edge, waiting: true } : { ...edge, landed: true, waiting: false };
    case "settle":
      return edge.waiting ? { ...edge, landed: true, waiting: false } : edge;
    case "scrolled": {
      const next = { landed: edge.landed || edge.waiting, waiting: false, away: !atNewestEdge(event.offset) };
      return next.landed === edge.landed && next.waiting === edge.waiting && next.away === edge.away ? edge : next;
    }
  }
}

export const atNewest = (edge: Edge): boolean => edge.landed && !edge.away;
