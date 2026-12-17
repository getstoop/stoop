import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BROWSER_CHOICE_STORAGE_KEY,
  browserChosen,
  rememberBrowserChoice,
} from "./browserChoice";

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 17);

let stored: Map<string, string>;

beforeEach(() => {
  stored = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => stored.get(k) ?? null,
    setItem: (k: string, v: string) => stored.set(k, v),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the remembered browser choice", () => {
  it("is not there until someone makes it", () => {
    expect(browserChosen(NOW)).toBe(false);
  });

  it("lasts 30 days from the moment it is made", () => {
    rememberBrowserChoice(NOW);
    expect(browserChosen(NOW)).toBe(true);
    expect(browserChosen(NOW + 30 * DAY_MS - 1)).toBe(true);
    expect(browserChosen(NOW + 30 * DAY_MS)).toBe(false);
  });

  it("asks again when the stored value is not a time", () => {
    stored.set(BROWSER_CHOICE_STORAGE_KEY, "yes");
    expect(browserChosen(NOW)).toBe(false);
  });

  it("asks when storage is unavailable, and saving there does not throw", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    });
    expect(() => rememberBrowserChoice(NOW)).not.toThrow();
    expect(browserChosen(NOW)).toBe(false);
  });
});
