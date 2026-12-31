// Holding a list at its newest edge while what has arrived there is
// drawn. The list follows a row by itself, sliding it in, but only from
// near the edge, and another row drawn stops the slide under way for good.
// So rows in quick succession, or a long run of them, which is drawn in
// several passes, could leave the list partway up rows already read. One
// scroll to the edge as they arrive is no use: it runs before they are
// drawn. For a moment from such an arrival, then, the list is put at the
// edge each time its content changes size, unless the reader has a finger
// on it or it is sent somewhere else. A row on its own is left to slide in.
//
// A tall row pushes the list well away from the edge while it slides in,
// as a run of rows does while it is drawn. The reader has not left the
// edge by that, so what arrives in the meantime counts as arriving there.

// Long enough for a run of rows to be drawn.
const HOLD_MS = 1000;
// Longer than the list's own slide takes.
const SLIDE_MS = 300;

export function createEdgeHold(toEdge: () => void, now: () => number = Date.now) {
  let until = 0;
  // The last arrival at the edge, unless the list has left it since.
  let lastArrival = Number.NEGATIVE_INFINITY;
  let dragging = false;
  const letGo = () => {
    until = 0;
    lastArrival = Number.NEGATIVE_INFINITY;
  };
  // Whether what arrives now counts as arriving at the edge, wherever the
  // list is: it is held there, or the last row is still sliding in.
  const holding = () => now() < until || now() - lastArrival < SLIDE_MS;
  return {
    holding,
    // The reader has a finger on the list.
    dragging: () => dragging,
    // Rows arrived, one or `several` at once, with the list at its edge or
    // not as it last told.
    arrived(several: boolean, atEdge: boolean) {
      if (dragging) return;
      const held = holding();
      if (!atEdge && !held) return;
      lastArrival = now();
      if (several || held) until = lastArrival + HOLD_MS;
    },
    // The list's content changed size.
    resized() {
      if (now() < until) toEdge();
    },
    dragStarted() {
      letGo();
      dragging = true;
    },
    dragEnded() {
      dragging = false;
    },
    // The list is going to a row, or the app has left the front, where a
    // drag under way ends unsaid.
    release() {
      letGo();
      dragging = false;
    },
  };
}
