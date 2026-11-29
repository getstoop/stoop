import { describe, expect, it } from "vitest";
import {
  claimPlayback,
  cycleClipSpeed,
  releasePlayback,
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
