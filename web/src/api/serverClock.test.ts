import { create } from "@bufbuild/protobuf";
import { timestampFromMs } from "@bufbuild/protobuf/wkt";
import { describe, expect, it, vi } from "vitest";
import { SessionSchema } from "../gen/stoop/auth/v1/auth_pb";
import { recentSignIn, recentSignInEnds } from "./recentSignIn";
import { clockOffset } from "./serverClock";

// The hook's module reads the sessions query, whose client needs a page.
vi.mock("./queries", () => ({ useSessions: () => ({}) }));

const minutes = (n: number) => n * 60 * 1000;
// The server's time when it answered, to the second as the header has it.
const serverNow = Date.parse("Sat, 19 Dec 2026 12:00:00 GMT");
const header = new Date(serverNow).toUTCString();

// Whether a session the server made `age` ago reads as recent in a
// browser whose clock is `skew` ahead of the server's, as the hook works
// it out: the window in server time, the browser's clock moved onto it.
const recentWith = (age: number, skew: number) => {
  const browserNow = serverNow + skew;
  const offset = clockOffset(header, browserNow);
  const session = create(SessionSchema, {
    createdAt: timestampFromMs(serverNow - age),
  });
  return recentSignIn(
    true,
    recentSignInEnds(session),
    null,
    browserNow + offset,
  );
};

describe("clockOffset", () => {
  it("is how far the server's clock is ahead of this one", () => {
    expect(clockOffset(header, serverNow - minutes(5))).toBe(minutes(5));
    expect(clockOffset(header, serverNow + minutes(5))).toBe(-minutes(5));
  });

  it("is no difference without a header it can read", () => {
    expect(clockOffset(null, serverNow)).toBe(0);
    expect(clockOffset("", serverNow)).toBe(0);
    expect(clockOffset("not a date", serverNow)).toBe(0);
  });
});

describe("a recent sign-in on a clock that is off", () => {
  it("is still recent just after confirming on a clock 35 minutes fast", () => {
    expect(recentWith(minutes(1), minutes(35))).toBe(true);
  });

  it("is still old on a clock 35 minutes slow", () => {
    expect(recentWith(minutes(31), -minutes(35))).toBe(false);
  });

  it("goes by the server's time either way", () => {
    expect(recentWith(minutes(29), -minutes(35))).toBe(true);
    expect(recentWith(minutes(31), minutes(35))).toBe(false);
  });
});
