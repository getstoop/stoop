// How far sideways a finger may move and still tap (as the viewer's
// TAP_SLOP).
export const TAP_SLOP = 10;

// Whether a press is a tap, from where across the screen the finger came
// down and where it was let go: further apart than the slop it is a
// swipe. A press with no place is not a touch (a screen reader's or a
// keyboard's click comes with neither) and is always a tap.
export function isTap(downX: number | null, upX: number | undefined): boolean {
  if (downX === null || typeof upX !== "number") return true;
  return Math.abs(upX - downX) <= TAP_SLOP;
}
