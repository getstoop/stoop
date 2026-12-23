import type { Landing } from "@stoop/core/channelScreen";
import type { GroupedRow } from "@stoop/core/grouping";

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

// A landing on a row of the list.
export type RowLanding = Exclude<Landing, "bottom">;

// Whether the row is the one landed on: the message's, or the "New" line.
export const showsLanding = (row: GroupedRow, landOn: RowLanding) =>
  "id" in landOn ? "message" in row && row.message.id === landOn.id : row.kind === "new";

// A landing the channel's log asks of its list (core/channelScreen
// `landOn`), as the list's screen works through it (useLanding): what is
// known of it so far, and below what each thing that happens makes of
// that. Pure, so the order of things can be tested: the hook only tells
// it what happened and does what it says.
//
// The phases: `held` is a landing that waits for the screen to be on
// top with nothing to place meanwhile (the bottom, or a row the list
// does not show); `waiting` one whose row is not laid out yet; `quiet`
// one whose row is placed under another screen, the ring and the word to
// the log still owed; `settling` one placed and ringed, waiting for the
// list to tell of the scroll; `done` one the log has been told is made.
export type LandingState = {
  landOn: Landing | null;
  phase: "idle" | "held" | "waiting" | "quiet" | "settling" | "done";
  // The row landed on, by the list's key.
  key: string;
  // Under another screen: placed, but not ringed or said made.
  quiet: boolean;
  // The list has been scrolled near the row, once.
  neared: boolean;
  // The wait for the row is being timed, and has run out.
  timed: boolean;
  gaveUp: boolean;
};

export const NO_LANDING: LandingState = {
  landOn: null,
  phase: "idle",
  key: "",
  quiet: false,
  neared: false,
  timed: false,
  gaveUp: false,
};

// The two waits: for a row to be laid out at all (`giveUp`), and for the
// scroll event after a row was placed (`settle`; none comes when the
// list was there already).
export type LandingTimer = "giveUp" | "settle";

export type LandingEvent =
  // The log's landing as the screen renders it: null for none. `row` is
  // the row that shows the message, or the "New" line, if the list has
  // one, and whether it is laid out; `opening`, whether the list was
  // mounted for this landing, on the page that holds the row.
  | {
      type: "landing";
      landOn: Landing | null;
      row: { key: string; laidOut: boolean } | null;
      opening: boolean;
      onTop: boolean;
    }
  // A row is laid out, and the list measured.
  | { type: "laidOut"; key: string }
  // The list scrolled.
  | { type: "scrolled" }
  | { type: "timer"; timer: LandingTimer }
  // The screen has gone.
  | { type: "gone" };

export type LandingEffect =
  // Scroll to the newest edge.
  | { type: "bottom" }
  // Scroll near the row, by the list's estimate, so that it draws it.
  | { type: "near"; key: string }
  // Scroll the row to its place (rowPlacement).
  | { type: "place"; key: string }
  | { type: "flash"; id: string }
  // Show a list that was mounted unseen for this landing.
  | { type: "show"; landOn: Landing }
  // Tell the log the landing is made.
  | { type: "landed" }
  | { type: "arm"; timer: LandingTimer }
  | { type: "disarm"; timer: LandingTimer };

type Step = { state: LandingState; effects: LandingEffect[] };

// What happens next. A row laid out is placed, its place in the list
// being known. One that isn't, in a list just mounted on the page that
// holds it, is waited for: that list draws the whole page at once, so
// the row is on its way with no scroll. In a list that was there already
// the row is out of what is drawn, so the list scrolls near it first,
// once, and the row is placed when that has drawn it. The wait is timed
// once for a landing, however often the rows change meanwhile, so a
// list mounted unseen is always shown by the time it runs out: the row
// is then scrolled to as well as the list can, and the landing made.
//
// A landing placed on top is ringed (not the "New" line, which nothing
// linked to), and said made to the log only when the list has told of a
// scroll, or the short wait for one is over: the log asks for no newer
// page while a landing is owed, and a list just mounted reports its
// newest edge reached until it knows it has moved.
// Under another screen the row is placed and the list shown, and the
// rest waits for the screen to be back on top. Another landing takes
// the place of one under way, whose timers go with it.
export function landingNext(state: LandingState, event: LandingEvent): Step {
  switch (event.type) {
    case "gone":
      return state.phase === "idle" ? { state, effects: [] } : ended();
    case "landing":
      return landingAsked(state, event);
    case "laidOut":
      if (state.phase !== "waiting" || state.key !== event.key) return { state, effects: [] };
      return placed(state, []);
    case "scrolled":
      if (state.phase !== "settling") return { state, effects: [] };
      return { state: { ...state, phase: "done" }, effects: [{ type: "disarm", timer: "settle" }, { type: "landed" }] };
    case "timer":
      if (event.timer === "settle") {
        if (state.phase !== "settling") return { state, effects: [] };
        return { state: { ...state, phase: "done" }, effects: [{ type: "landed" }] };
      }
      if (state.phase !== "waiting") return { state, effects: [] };
      return placed({ ...state, timed: false, gaveUp: true }, []);
  }
}

const ended = (): Step => ({
  state: NO_LANDING,
  effects: [
    { type: "disarm", timer: "giveUp" },
    { type: "disarm", timer: "settle" },
  ],
});

function landingAsked(held: LandingState, event: Extract<LandingEvent, { type: "landing" }>): Step {
  const { landOn, row, onTop } = event;
  if (landOn === null) return held.phase === "idle" ? { state: held, effects: [] } : ended();
  // Another landing starts from nothing, the one before and its timers
  // dropped.
  const fresh = held.landOn !== landOn;
  const effects: LandingEffect[] = fresh && held.phase !== "idle" ? ended().effects : [];
  const state: LandingState = fresh ? { ...NO_LANDING, landOn } : held;
  if (state.phase === "settling" || state.phase === "done") return { state, effects };
  if (landOn === "bottom") {
    if (!onTop) return { state: { ...state, phase: "held" }, effects };
    return { state: { ...state, phase: "done" }, effects: [...effects, { type: "bottom" }, { type: "landed" }] };
  }
  if (!row) {
    // No row to land on (one the list leaves out): nothing to wait for.
    if (state.timed) effects.push({ type: "disarm", timer: "giveUp" });
    effects.push({ type: "show", landOn });
    if (!onTop) return { state: { ...state, phase: "held", timed: false }, effects };
    return { state: { ...state, phase: "done", timed: false }, effects: [...effects, { type: "landed" }] };
  }
  const aimed = { ...state, key: row.key, quiet: !onTop };
  if (row.laidOut || state.gaveUp) return placed(aimed, effects);
  if (!aimed.neared && !event.opening) effects.push({ type: "near", key: row.key });
  if (!aimed.timed) effects.push({ type: "arm", timer: "giveUp" });
  return { state: { ...aimed, phase: "waiting", neared: aimed.neared || !event.opening, timed: true }, effects };
}

// The row scrolled to its place, and the list shown.
function placed(state: LandingState, before: LandingEffect[]): Step {
  const { landOn } = state;
  if (landOn === null || landOn === "bottom") return { state, effects: before };
  const effects: LandingEffect[] = [...before];
  if (state.timed) effects.push({ type: "disarm", timer: "giveUp" });
  effects.push({ type: "place", key: state.key }, { type: "show", landOn });
  if (state.quiet) return { state: { ...state, phase: "quiet", timed: false }, effects };
  if ("id" in landOn) effects.push({ type: "flash", id: landOn.id });
  effects.push({ type: "arm", timer: "settle" });
  return { state: { ...state, phase: "settling", timed: false }, effects };
}
