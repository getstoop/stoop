import { RECENT_SIGN_IN_MS } from "@stoop/core/recentSignIn";
import { describe, expect, it } from "vitest";
import { recentState } from "./recentState";

const signedIn = 1_000_000_000;
const until = signedIn + RECENT_SIGN_IN_MS;
const minutes = (count: number) => count * 60 * 1000;

describe("recentState", () => {
  it("is asking while the server is asked, and unknown when it can't be had", () => {
    expect(recentState(undefined, null, signedIn)).toBe("asking");
    expect(recentState(null, null, signedIn)).toBe("unknown");
  });

  it("is recent inside the window and old after it, with the clocks agreed", () => {
    expect(recentState({ until, offset: 0 }, null, signedIn + minutes(1))).toBe("recent");
    expect(recentState({ until, offset: 0 }, null, until)).toBe("old");
  });

  it("is recent just after signing in on a phone whose clock runs 40 minutes fast", () => {
    expect(recentState({ until, offset: -minutes(40) }, null, signedIn + minutes(41))).toBe("recent");
  });

  it("is old on a phone whose clock runs slow, once the server's window has ended", () => {
    expect(recentState({ until, offset: minutes(40) }, null, signedIn)).toBe("old");
  });

  it("is old once the timer closed the window", () => {
    expect(recentState({ until, offset: 0 }, until, signedIn)).toBe("old");
  });
});
