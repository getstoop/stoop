import { describe, expect, it, vi } from "vitest";
import { createNewerAsk } from "./newerAsk";

const HEIGHT = 900;

// A list landed at `offset`, after its own ask while the landing was owed.
function landedAt(offset: number) {
  const ask = vi.fn();
  const list = createNewerAsk(ask);
  list.scrolled(offset, HEIGHT);
  list.landed();
  return { ask, list };
}

describe("createNewerAsk", () => {
  it("asks for nothing on landing near the edge, nor when an older page has the list ask again", () => {
    const { ask, list } = landedAt(350);
    list.reached();
    expect(ask).not.toHaveBeenCalled();
  });

  it("asks once the reader moves toward the newest from there, which the list would not", () => {
    const { ask, list } = landedAt(350);
    list.scrolled(345, HEIGHT);
    expect(ask).not.toHaveBeenCalled();
    list.scrolled(320, HEIGHT);
    list.scrolled(300, HEIGHT);
    expect(ask).toHaveBeenCalledTimes(1);
    // The list's own asks go through from then on.
    list.reached();
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it("asks for nothing while the reader scrolls up, or the keyboard moves the rows and back", () => {
    const { ask, list } = landedAt(350);
    for (const offset of [450, 600, 350]) list.scrolled(offset, HEIGHT);
    expect(ask).not.toHaveBeenCalled();
  });

  it("leaves the ask to the list when the landing was far from the edge", () => {
    const { ask, list } = landedAt(2000);
    list.scrolled(1900, HEIGHT);
    expect(ask).not.toHaveBeenCalled();
    list.reached();
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("asks at once on landing at the very edge, where there is nowhere to scroll", () => {
    expect(landedAt(0).ask).toHaveBeenCalledTimes(1);
    // With no scroll to tell of, the list being there already.
    const ask = vi.fn();
    createNewerAsk(ask).landed();
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("holds the list's ask again from another landing", () => {
    const { ask, list } = landedAt(350);
    list.scrolled(300, HEIGHT);
    list.scrolled(400, HEIGHT);
    list.landed();
    list.reached();
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("passes the list's asks through where nothing was landed on", () => {
    const ask = vi.fn();
    createNewerAsk(ask).reached();
    expect(ask).toHaveBeenCalledTimes(1);
  });
});
