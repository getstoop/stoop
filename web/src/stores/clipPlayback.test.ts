import { afterEach, describe, expect, it, vi } from "vitest";
import {
  claimPlayback,
  cycleClipSpeed,
  pausePlayback,
  releasePlayback,
  savedSpeed,
  useClipPlaybackStore,
} from "./clipPlayback";

function player() {
  const made = {
    pauses: 0,
    pause: () => {
      made.pauses++;
    },
  };
  return made;
}

describe("one clip plays at a time", () => {
  it("pauses the player before when another starts", () => {
    const first = player();
    const second = player();
    claimPlayback(first);
    claimPlayback(second);
    expect(first.pauses).toBe(1);
    expect(second.pauses).toBe(0);
    releasePlayback(second);
  });

  it("does not pause a player that starts again", () => {
    const only = player();
    claimPlayback(only);
    claimPlayback(only);
    expect(only.pauses).toBe(0);
    releasePlayback(only);
  });

  it("leaves a player that already stopped alone", () => {
    const first = player();
    const second = player();
    claimPlayback(first);
    releasePlayback(first);
    claimPlayback(second);
    expect(first.pauses).toBe(0);
    releasePlayback(second);
  });

  it("ignores a release from a player that is not the one", () => {
    const first = player();
    const second = player();
    const third = player();
    claimPlayback(first);
    claimPlayback(second);
    releasePlayback(first);
    claimPlayback(third);
    expect(second.pauses).toBe(1);
    releasePlayback(third);
  });
});

describe("pausing for a recording", () => {
  it("pauses the player that has the turn, once", () => {
    const only = player();
    claimPlayback(only);
    pausePlayback();
    pausePlayback();
    expect(only.pauses).toBe(1);
  });

  it("does nothing when no clip is playing", () => {
    expect(() => pausePlayback()).not.toThrow();
  });
});

describe("the saved speed", () => {
  afterEach(() => vi.unstubAllGlobals());
  const stored = (value: string | null) =>
    vi.stubGlobal("localStorage", { getItem: () => value });

  it("is the one stored", () => {
    stored("1.5");
    expect(savedSpeed()).toBe(1.5);
  });

  it("is 1 when the stored value is not a speed", () => {
    stored("3");
    expect(savedSpeed()).toBe(1);
    stored("fast");
    expect(savedSpeed()).toBe(1);
  });

  it("is 1 when nothing is stored", () => {
    stored(null);
    expect(savedSpeed()).toBe(1);
  });

  it("is 1 where there is no storage to read", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
    });
    expect(savedSpeed()).toBe(1);
  });
});

describe("clip speed", () => {
  it("starts at 1 and cycles for every player", () => {
    expect(useClipPlaybackStore.getState().speed).toBe(1);
    cycleClipSpeed();
    expect(useClipPlaybackStore.getState().speed).toBe(1.5);
    cycleClipSpeed();
    expect(useClipPlaybackStore.getState().speed).toBe(2);
    cycleClipSpeed();
    expect(useClipPlaybackStore.getState().speed).toBe(1);
  });
});
