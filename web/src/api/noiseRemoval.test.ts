import { beforeEach, describe, expect, it, vi } from "vitest";

// The store reads localStorage as its module loads, so each case sets
// the storage up and then imports a fresh copy.
function storage(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial));
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => items.set(key, value),
  });
  return items;
}

async function load() {
  vi.resetModules();
  return import("./noiseRemoval");
}

beforeEach(() => {
  vi.unstubAllGlobals();
});

describe("clampStrength", () => {
  it("keeps a strength between the slider's ends", async () => {
    const { clampStrength, MIN_STRENGTH, MAX_STRENGTH } = await load();
    expect(MIN_STRENGTH).toBe(6);
    expect(MAX_STRENGTH).toBe(25);
    expect(clampStrength(6)).toBe(6);
    expect(clampStrength(25)).toBe(25);
    expect(clampStrength(5)).toBe(6);
    expect(clampStrength(-40)).toBe(6);
    expect(clampStrength(26)).toBe(25);
    expect(clampStrength(100)).toBe(25);
    expect(clampStrength("20")).toBe(20);
    expect(clampStrength(12.6)).toBe(13);
  });

  it("reads anything that is not a number as the default", async () => {
    const { clampStrength, DEFAULT_STRENGTH } = await load();
    expect(DEFAULT_STRENGTH).toBe(15);
    for (const bad of ["", "loud", null, undefined, Number.NaN, {}, Infinity])
      expect(clampStrength(bad)).toBe(15);
  });
});

describe("the stored choice", () => {
  it("is off at the default strength when nothing is stored", async () => {
    storage();
    const { useNoiseRemovalStore } = await load();
    const state = useNoiseRemovalStore.getState();
    expect(state.enabled).toBe(false);
    expect(state.strength).toBe(15);
    expect(state.phase).toBe("off");
    expect(state.capture).toBe("off");
    expect(state.fellBack).toBe(false);
  });

  it("reads what was stored", async () => {
    storage({
      "stoop.noiseRemoval": "on",
      "stoop.noiseRemovalStrength": "22",
    });
    const { useNoiseRemovalStore } = await load();
    expect(useNoiseRemovalStore.getState().enabled).toBe(true);
    expect(useNoiseRemovalStore.getState().strength).toBe(22);
  });

  it("reads bad stored values as off and within the ends", async () => {
    for (const [enabled, strength, want] of [
      ["yes", "99", 25],
      ["true", "0", 6],
      ["", "", 15],
      ["ON", "strong", 15],
    ] as const) {
      storage({
        "stoop.noiseRemoval": enabled,
        "stoop.noiseRemovalStrength": strength,
      });
      const { useNoiseRemovalStore } = await load();
      expect(useNoiseRemovalStore.getState().enabled).toBe(false);
      expect(useNoiseRemovalStore.getState().strength).toBe(want);
    }
  });

  it("is off when storage cannot be read", async () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    });
    const { useNoiseRemovalStore } = await load();
    expect(useNoiseRemovalStore.getState().enabled).toBe(false);
    expect(useNoiseRemovalStore.getState().strength).toBe(15);
    // And a change still holds for the page.
    useNoiseRemovalStore.getState().setEnabled(true);
    expect(useNoiseRemovalStore.getState().enabled).toBe(true);
  });

  it("stores the switch and a clamped strength", async () => {
    const items = storage();
    const { useNoiseRemovalStore } = await load();
    useNoiseRemovalStore.getState().setEnabled(true);
    useNoiseRemovalStore.getState().setStrength(40);
    expect(items.get("stoop.noiseRemoval")).toBe("on");
    expect(items.get("stoop.noiseRemovalStrength")).toBe("25");
    expect(useNoiseRemovalStore.getState().strength).toBe(25);
    useNoiseRemovalStore.getState().setEnabled(false);
    expect(items.get("stoop.noiseRemoval")).toBe("off");
  });

  it("falls back to off, stored, and says so until turned on again", async () => {
    const items = storage({ "stoop.noiseRemoval": "on" });
    const { useNoiseRemovalStore } = await load();
    useNoiseRemovalStore.getState().setPhase("on");
    useNoiseRemovalStore.getState().fallBack();
    let state = useNoiseRemovalStore.getState();
    expect(state.enabled).toBe(false);
    expect(state.fellBack).toBe(true);
    expect(state.phase).toBe("off");
    expect(items.get("stoop.noiseRemoval")).toBe("off");
    // Turning it off by hand leaves the note; on again is the retry.
    state.setEnabled(false);
    expect(useNoiseRemovalStore.getState().fellBack).toBe(true);
    state.setEnabled(true);
    state = useNoiseRemovalStore.getState();
    expect(state.enabled).toBe(true);
    expect(state.fellBack).toBe(false);
  });

  it("counts each reopening of the call's microphone", async () => {
    storage();
    const { useNoiseRemovalStore } = await load();
    useNoiseRemovalStore.getState().setCapture("on");
    useNoiseRemovalStore.getState().setCapture("on");
    expect(useNoiseRemovalStore.getState().capture).toBe("on");
    expect(useNoiseRemovalStore.getState().reopened).toBe(2);
  });
});
