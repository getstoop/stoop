import { create } from "@bufbuild/protobuf";
import { timestampFromMs } from "@bufbuild/protobuf/wkt";
import { describe, expect, it, vi } from "vitest";
import { SessionSchema } from "../gen/stoop/auth/v1/auth_pb";
import { RECENT_SIGN_IN_MS, recentSignInEnds } from "./recentSignIn";

// The hook's module reads the sessions query, whose client needs a page.
vi.mock("./queries", () => ({
  useSessions: () => ({}),
  useServerClockOffset: () => 0,
}));

const signedIn = 1_000_000_000;
const minutes = (n: number) => n * 60 * 1000;

describe("recentSignInEnds", () => {
  it("is the usual window after the sign-in", () => {
    const session = create(SessionSchema, {
      createdAt: timestampFromMs(signedIn),
    });
    expect(recentSignInEnds(session)).toBe(signedIn + RECENT_SIGN_IN_MS);
  });

  it("is the longer window's end on the session that has one", () => {
    const session = create(SessionSchema, {
      createdAt: timestampFromMs(signedIn),
      recentUntil: timestampFromMs(signedIn + minutes(90)),
    });
    expect(recentSignInEnds(session)).toBe(signedIn + minutes(90));
  });

  it("is never sooner than the usual window after the sign-in", () => {
    const session = create(SessionSchema, {
      createdAt: timestampFromMs(signedIn),
      recentUntil: timestampFromMs(signedIn + minutes(1)),
    });
    expect(recentSignInEnds(session)).toBe(signedIn + RECENT_SIGN_IN_MS);
  });

  it("is never without a current session", () => {
    expect(recentSignInEnds(undefined)).toBe(0);
  });
});
