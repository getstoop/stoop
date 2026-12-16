// How many animated files load at once, so the rest of the app keeps its
// connections while a picker full of them fills in (web's
// ANIMATIONS_AT_ONCE).
const ANIMATIONS_AT_ONCE = 3;

// What a cell in the reaction picker draws: its still, or its animated
// file, playing or paused at the frame it is on.
type EmojiPlayMode = "still" | "paused" | "playing";

// A custom emoji in a cell: `id` is the emoji's, `animated` whether it
// has an animated file to load, `animation` how far that has got in
// this cell.
type Cell = {
  row: string;
  id: string;
  animated: boolean;
  answered: boolean;
  animation: "waiting" | "loading" | "ready";
};

// Plays the reaction picker's custom emoji in web's order
// (components/EmojiPicker/emojiLoader.ts): once every cell on screen has
// answered (its image loaded or failed), the animated files of those on
// screen load, a few at a time, each drawn over its still once it has
// loaded. On screen is the rows the list last reported in view
// (`show`). Every cell starts with its still and waits its turn, even
// for an emoji another cell has played: a cell that unmounts takes its
// place in the queue with it. One that has left the screen when its turn
// comes waits until it is back; one off screen is paused. A failed
// animation keeps its still and is not asked for again in any cell while
// the picker is open. The queue moves on after the current commit, so a
// picker closing or a search replacing the grid starts nothing for the
// cells it takes away.
export class EmojiPlayQueue {
  private readonly cells = new Map<string, Cell>();
  // By emoji ID.
  private readonly failed = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private shown = new Set<string>();
  private nextQueued = false;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  // Still until the cell is tracked and its turn has come.
  mode(key: string): EmojiPlayMode {
    const cell = this.cells.get(key);
    if (cell?.animation !== "loading" && cell?.animation !== "ready") return "still";
    return this.shown.has(cell.row) ? "playing" : "paused";
  }

  // Follows one cell until the returned function forgets it.
  track(key: string, row: string, id: string, animated: boolean): () => void {
    this.cells.set(key, { row, id, animated, answered: false, animation: "waiting" });
    this.queueNext();
    return () => {
      this.cells.delete(key);
      this.queueNext();
    };
  }

  // The rows in view, by key.
  show(rows: string[]) {
    this.shown = new Set(rows);
    this.changed();
    this.queueNext();
  }

  // A cell's image has loaded or failed.
  answered(key: string) {
    const cell = this.cells.get(key);
    if (!cell || cell.answered) return;
    cell.answered = true;
    this.queueNext();
  }

  // A cell's animated file has loaded and can play, or has failed.
  played(key: string, ok: boolean) {
    const cell = this.cells.get(key);
    if (cell?.animation !== "loading") return;
    cell.animation = ok ? "ready" : "waiting";
    if (!ok) this.failed.add(cell.id);
    this.changed();
    this.queueNext();
  }

  private changed() {
    for (const listener of this.listeners) listener();
  }

  private queueNext() {
    if (this.nextQueued) return;
    this.nextQueued = true;
    queueMicrotask(() => {
      this.nextQueued = false;
      this.next();
    });
  }

  private next() {
    const cells = [...this.cells.values()];
    const onScreen = cells.filter((cell) => this.shown.has(cell.row));
    if (onScreen.some((cell) => !cell.answered)) return;
    let loading = cells.filter((cell) => cell.animation === "loading").length;
    let started = false;
    for (const cell of onScreen) {
      if (loading >= ANIMATIONS_AT_ONCE) break;
      if (!cell.animated || cell.animation !== "waiting" || this.failed.has(cell.id)) continue;
      cell.animation = "loading";
      loading += 1;
      started = true;
    }
    if (started) this.changed();
  }
}
