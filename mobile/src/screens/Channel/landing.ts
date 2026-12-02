// Where a list's scrollToIndex puts a row: `viewPosition` is how far
// along the room left around the row its near edge sits (0.5 the middle),
// `viewOffset` is taken off after.
export type Placement = { viewPosition: number; viewOffset: number };

// The middle of the list.
export const CENTRED: Placement = { viewPosition: 0.5, viewOffset: 0 };

// Where a row the list scrolls to goes: in the middle while its top stays
// clear of the header floating over the list's head (`head` is how far
// down that reaches), and otherwise by its top, just under the header, so
// a message taller than the room shows how it starts and not its middle
// or its end. A row not laid out yet has no height to go by, and goes in
// the middle. On an upside-down list the offset counts from the bottom,
// so the top is placed by how far the row's foot sits from the list's:
// as a share of the room around the row while the row fits under the
// header (which the list keeps from scrolling past its newest edge), and
// as a distance below the list's foot once it doesn't.
export function rowPlacement(height: number | undefined, viewport: number, head: number): Placement {
  if (height === undefined || viewport <= 0) return CENTRED;
  if ((viewport - height) / 2 >= head) return CENTRED;
  const foot = viewport - head - height;
  if (foot > 0) return { viewPosition: foot / (viewport - height), viewOffset: 0 };
  return { viewPosition: 0, viewOffset: foot };
}

// What a landing on a row does next. A row laid out is placed
// (rowPlacement), its place in the list being known. One that isn't, in a
// list just mounted on the page that holds it (`opening`), is waited for:
// that list draws the whole page at once, so the row is on its way with
// no scroll. In a list that was there already the row is out of what is
// drawn, so the list scrolls near it first, by its estimate, and the row
// is placed once that has drawn it.
export type LandingStep = "place" | "wait" | "near";

export function landingStep(laidOut: boolean, opening: boolean): LandingStep {
  if (laidOut) return "place";
  return opening ? "wait" : "near";
}
