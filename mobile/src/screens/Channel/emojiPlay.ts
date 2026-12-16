// How many animated files load at once, so the rest of the app keeps its
// connections while a picker full of them fills in (web's
// ANIMATIONS_AT_ONCE).
const ANIMATIONS_AT_ONCE = 3;

// What a cell in the reaction picker draws: its still, or its animated
// file, playing or paused at the frame it is on.
type EmojiPlayMode = "still" | "paused" | "playing";

// A custom emoji in a cell: `id` is the emoji's, `animated` whether it
// has an animated file to load.
type Cell = { row: string; id: string; animated: boolean; answered: boolean };

// Plays the reaction picker's custom emoji in web's order
// (components/EmojiPicker/emojiLoader.ts): once every cell on screen has
// answered (its image loaded or failed), the animated files of those on
// screen load, a few at a time, each drawn over its still once it has
// loaded. On screen is the rows the list last reported in view
// (`show`). One that has left the screen when its turn comes waits until
// it is back; one off screen is paused. A failed animation keeps its
// still and is not asked for again while the picker is open. The queue
// moves on after the current commit, so a picker closing or a search
// replacing the grid starts nothing for the cells it takes away.
export class EmojiPlayQueue {
  private readonly cells = new Map<string, Cell>();
  // By emoji ID: the same emoji can be in two sections at once.
  private readonly animations = new Map<string, "loading" | "ready" | "failed">();
  private readonly listeners = new Set<() => void>();
  private shown = new Set<string>();
  private nextQueued = false;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  mode(row: string, id: string): EmojiPlayMode {
    const animation = this.animations.get(id);
    if (animation !== "loading" && animation !== "ready") return "still";
    return this.shown.has(row) ? "playing" : "paused";
  }

  // Follows one cell until the returned function forgets it. A cell
  // forgotten while its emoji's file loads, with no other cell showing
  // that emoji, gives its place back: the image view that loaded it is
  // gone, and the emoji is asked for again when it is next on screen.
  track(key: string, row: string, id: string, animated: boolean): () => void {
    this.cells.set(key, { row, id, animated, answered: false });
    this.queueNext();
    return () => {
      this.cells.delete(key);
      const showing = [...this.cells.values()].some((cell) => cell.id === id);
      if (!showing && this.animations.get(id) === "loading") this.animations.delete(id);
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

  // An emoji's animated file has loaded and can play, or has failed.
  played(id: string, ok: boolean) {
    if (this.animations.get(id) !== "loading") return;
    this.animations.set(id, ok ? "ready" : "failed");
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
    const onScreen = [...this.cells.values()].filter((cell) => this.shown.has(cell.row));
    if (onScreen.some((cell) => !cell.answered)) return;
    let loading = [...this.animations.values()].filter((animation) => animation === "loading").length;
    let started = false;
    for (const { id, animated } of onScreen) {
      if (loading >= ANIMATIONS_AT_ONCE) break;
      if (!animated || this.animations.has(id)) continue;
      this.animations.set(id, "loading");
      loading += 1;
      started = true;
    }
    if (started) this.changed();
  }
}
