import type { RefObject } from "react";

// How far beyond what the picker shows a still is asked for: a few rows.
const NEAR = "120px 0px";

// How many animated files load at once, so the rest of the app keeps its
// connections while a picker full of them fills in.
const ANIMATIONS_AT_ONCE = 3;

type Option = {
  // The animated file's address, or null when it has none to play.
  animated: string | null;
  showStill: () => void;
  play: () => void;
  still: "unasked" | "asked" | "answered";
  animation: "waiting" | "loading" | "done";
  onScreen: boolean;
};

// Loads the picker's custom emoji in order: a still once it is near the
// screen; then, once every still asked for has answered (loaded or
// failed), the animated files of those on screen, a few at a time, each
// played once it has loaded and decoded so the swap shows no gap. One
// that has left the screen when its turn comes waits until it is back.
// A failed animation keeps its still and is not asked for again. Close
// stops it: the observers go and the files still loading are dropped.
export class EmojiLoader {
  private readonly root: RefObject<HTMLElement | null>;
  private readonly options = new Map<Element, Option>();
  private readonly loading = new Set<HTMLImageElement>();
  // Stills asked for and not yet answered.
  private asking = 0;
  private near: IntersectionObserver | null = null;
  private visible: IntersectionObserver | null = null;

  constructor(root: RefObject<HTMLElement | null>) {
    this.root = root;
  }

  // Follows one emoji's button until the returned function forgets it.
  track(
    element: Element,
    animated: string | null,
    showStill: () => void,
    play: () => void,
  ): () => void {
    this.options.set(element, {
      animated,
      showStill,
      play,
      still: "unasked",
      animation: "waiting",
      onScreen: false,
    });
    this.observers().near.observe(element);
    if (animated) this.observers().visible.observe(element);
    return () => {
      const option = this.options.get(element);
      if (!option) return;
      this.options.delete(element);
      this.near?.unobserve(element);
      this.visible?.unobserve(element);
      if (option.still === "asked") {
        this.asking--;
        this.next();
      }
    };
  }

  // Its image has loaded or failed: the still, unless pointing at it
  // asked for the animation first.
  stillAnswered(element: Element) {
    const option = this.options.get(element);
    if (option?.still !== "asked") return;
    option.still = "answered";
    this.asking--;
    this.next();
  }

  // Pointed at or focused: it plays now, ahead of the queue.
  playNow(element: Element) {
    const option = this.options.get(element);
    if (!option?.animated) return;
    option.animation = "done";
    option.play();
  }

  close() {
    this.near?.disconnect();
    this.visible?.disconnect();
    this.near = null;
    this.visible = null;
    for (const image of this.loading) image.src = "";
    this.loading.clear();
  }

  // Made on first use: an option's effect runs before the picker's own.
  private observers() {
    const root = this.root.current;
    this.near ??= new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const option = this.options.get(entry.target);
          if (!entry.isIntersecting || option?.still !== "unasked") continue;
          option.still = "asked";
          this.asking++;
          this.near?.unobserve(entry.target);
          option.showStill();
        }
      },
      { root, rootMargin: NEAR },
    );
    this.visible ??= new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const option = this.options.get(entry.target);
          if (option) option.onScreen = entry.isIntersecting;
        }
        this.next();
      },
      { root },
    );
    return { near: this.near, visible: this.visible };
  }

  private next() {
    if (this.asking > 0) return;
    for (const option of this.options.values()) {
      if (this.loading.size >= ANIMATIONS_AT_ONCE) return;
      if (
        option.animated &&
        option.animation === "waiting" &&
        option.onScreen &&
        option.still === "answered"
      ) {
        this.load(option, option.animated);
      }
    }
  }

  private load(option: Option, address: string) {
    option.animation = "loading";
    const image = new Image();
    image.src = address;
    this.loading.add(image);
    image
      .decode()
      .then(option.play, () => undefined)
      .finally(() => {
        this.loading.delete(image);
        option.animation = "done";
        this.next();
      });
  }
}
