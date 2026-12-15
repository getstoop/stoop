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
  // Its first image has loaded or failed, or it was played first.
  answered: boolean;
  animation: "waiting" | "loading" | "done";
  // Its animated file while it loads.
  image: HTMLImageElement | null;
  onScreen: boolean;
};

// Loads the picker's custom emoji in order: a still once it is near the
// screen; then, once every one on screen has answered (loaded or
// failed), the animated files of those on screen, a few at a time, each
// played once it has loaded and decoded so the swap shows no gap. One
// that has left the screen when its turn comes waits until it is back.
// A failed animation keeps its still and is not asked for again. An
// option forgotten (the picker closing, a search replacing the grid)
// drops its file if it is still loading, which the browser cancels.
export class EmojiLoader {
  private readonly root: RefObject<HTMLElement | null>;
  private readonly options = new Map<Element, Option>();
  private readonly loading = new Set<HTMLImageElement>();
  private nextQueued = false;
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
      answered: false,
      animation: "waiting",
      image: null,
      onScreen: false,
    });
    const { near, visible } = this.observers();
    near.observe(element);
    visible.observe(element);
    return () => {
      const image = this.options.get(element)?.image;
      if (image) image.src = "";
      this.options.delete(element);
      this.near?.unobserve(element);
      this.visible?.unobserve(element);
      this.queueNext();
    };
  }

  // Its image has loaded or failed.
  answered(element: Element) {
    const option = this.options.get(element);
    if (!option || option.answered) return;
    option.answered = true;
    this.queueNext();
  }

  // Pointed at or focused: it plays now, ahead of the queue, and its
  // still is no longer wanted.
  playNow(element: Element) {
    const option = this.options.get(element);
    if (!option?.animated) return;
    this.near?.unobserve(element);
    option.answered = true;
    option.animation = "done";
    option.play();
    this.queueNext();
  }

  // Made on first use: an option's effect runs before the picker's own.
  private observers() {
    const root = this.root.current;
    this.near ??= new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const option = this.options.get(entry.target);
          if (!entry.isIntersecting || !option) continue;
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
        this.queueNext();
      },
      { root },
    );
    return { near: this.near, visible: this.visible };
  }

  // After the current commit: a picker closing or a search replacing the
  // grid forgets its options one by one, and none of those still listed
  // must start loading on the way out.
  private queueNext() {
    if (this.nextQueued) return;
    this.nextQueued = true;
    queueMicrotask(() => {
      this.nextQueued = false;
      this.next();
    });
  }

  private next() {
    const shown = [...this.options.values()].filter(
      (option) => option.onScreen,
    );
    if (shown.some((option) => !option.answered)) return;
    for (const option of shown) {
      if (this.loading.size >= ANIMATIONS_AT_ONCE) return;
      if (option.animated && option.animation === "waiting") {
        this.load(option, option.animated);
      }
    }
  }

  private load(option: Option, address: string) {
    option.animation = "loading";
    const image = new Image();
    image.src = address;
    option.image = image;
    this.loading.add(image);
    image
      .decode()
      .then(option.play, () => {
        // Pointing at it later shows the still rather than ask again.
        option.animated = null;
      })
      .finally(() => {
        this.loading.delete(image);
        option.image = null;
        option.animation = "done";
        this.queueNext();
      });
  }
}
