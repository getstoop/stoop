import { atNewestEdge } from "./markable";

// Whether a list that opens on a row (the channel's or a thread's "New"
// line, a thread's focused reply) has the newest edge in view, so that
// its reads may follow (markable.ts). An upside-down list sits at its
// newest edge until the opening lands, so nothing is read before the
// screen knows where the landing goes, from the rows as the list has
// laid them out (useRowPlacement), not from effect order or a timer:
//
// - `deciding`: the rows from the newest through the landing row are
//   not all laid out, and those that are still fit.
// - `free`: they fit between the composer and the header, so the list
//   stays at its newest edge with the row in view; or the reader has
//   taken the list since. Its scroll offset says where it is.
// - `held`: they do not fit, so the list is scrolled to the row and the
//   newest edge is out of view. A scroll event at the edge does not
//   release it (one queued before the landing, a retry's estimate), only
//   the list seen away from the edge, after which its offset says, or
//   the reader taking it (a drag, the jump back, their own send).
export type Opening = "deciding" | "held" | "free";

export type OpeningEvent =
  // What the rows as laid out say: `fits` (fitsAtEdge), undefined for
  // not known yet.
  | { type: "measured"; fits: boolean | undefined }
  // The list scrolled, to this contentOffset.y.
  | { type: "scrolled"; offset: number }
  // The reader moved the list themselves.
  | { type: "taken" }
  // Another channel or thread shown in place.
  | { type: "reset" };

export function openingAfter(opening: Opening, event: OpeningEvent): Opening {
  switch (event.type) {
    case "measured":
      if (opening !== "deciding" || event.fits === undefined) return opening;
      return event.fits ? "free" : "held";
    case "scrolled":
      return opening === "held" && !atNewestEdge(event.offset) ? "free" : opening;
    case "taken":
      return "free";
    case "reset":
      return "deciding";
  }
}

// Whether the rows from the newest through the landing row, by their
// laid-out heights (newest first; undefined for one not laid out yet),
// fit in `room`: true, false once those known already overflow it, or
// undefined while that can't be told yet (a row or the room unmeasured).
export function fitsAtEdge(heights: (number | undefined)[], room: number): boolean | undefined {
  if (room <= 0) return undefined;
  let total = 0;
  for (const height of heights) {
    if (height === undefined) return undefined;
    total += height;
    if (total > room) return false;
  }
  return true;
}
