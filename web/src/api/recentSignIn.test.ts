import { describe, expect, it, vi } from "vitest";
import { recentSignIn } from "./recentSignIn";

// The hook's module reads the sessions query, whose client needs a page.
vi.mock("./queries", () => ({
  useSessions: () => ({}),
  useServerClockOffset: () => 0,
}));

const until = 1_000_000;

describe("recentSignIn", () => {
  it("is unknown while the sessions load", () => {
    expect(recentSignIn(false, until, null, until - 1000)).toBeUndefined();
  });

  it("is recent before the window ends", () => {
    expect(recentSignIn(true, until, null, until - 1000)).toBe(true);
  });

  it("is not once the window has ended", () => {
    expect(recentSignIn(true, until, null, until)).toBe(false);
    expect(recentSignIn(true, until, null, until + 1)).toBe(false);
  });

  it("is not once the timer closed it, even if it fired a little early", () => {
    expect(recentSignIn(true, until, until, until - 5)).toBe(false);
  });

  it("is recent again for a newer sign-in after an older one closed", () => {
    const later = until + 60_000;
    expect(recentSignIn(true, later, until, until + 1)).toBe(true);
  });

  it("is not without a current session", () => {
    expect(recentSignIn(true, 0, null, until)).toBe(false);
  });
});
