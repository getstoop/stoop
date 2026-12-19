import { create } from "@bufbuild/protobuf";
import { timestampFromMs } from "@bufbuild/protobuf/wkt";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type Session, SessionSchema } from "../gen/stoop/auth/v1/auth_pb";
import { useRecentSignIn } from "./recentSignIn";

// What the sessions query hands the hook: this session, and how far the
// server's clock is ahead of this browser's.
const fake = vi.hoisted(() => ({
  sessions: undefined as Session[] | undefined,
  offset: 0,
}));
vi.mock("./queries", () => ({
  useSessions: () => ({ data: fake.sessions }),
  useServerClockOffset: () => fake.offset,
}));

// Says what the hook says.
const Probe = () => String(useRecentSignIn());

const minutes = (count: number) => count * 60 * 1000;
const serverNow = Date.parse("2026-12-19T12:00:00Z");

// The hook's answer on its first render, in a browser whose clock is
// `skew` ahead of the server's, for a session the server made `age` ago.
const recentWith = (age: number, skew: number) => {
  vi.useFakeTimers({ now: serverNow + skew });
  fake.sessions = [
    create(SessionSchema, {
      current: true,
      createdAt: timestampFromMs(serverNow - age),
    }),
  ];
  fake.offset = -skew;
  return renderToStaticMarkup(createElement(Probe));
};

afterEach(() => {
  vi.useRealTimers();
  fake.sessions = undefined;
  fake.offset = 0;
});

describe("useRecentSignIn on a clock that is off", () => {
  it("is recent just after confirming on a clock 35 minutes fast", () => {
    expect(recentWith(minutes(1), minutes(35))).toBe("true");
  });

  it("is old after the window on a clock 35 minutes slow", () => {
    expect(recentWith(minutes(31), -minutes(35))).toBe("false");
  });

  it("goes by the server's time either way", () => {
    expect(recentWith(minutes(29), -minutes(35))).toBe("true");
    expect(recentWith(minutes(31), minutes(35))).toBe("false");
  });

  it("is unknown while the sessions load", () => {
    expect(renderToStaticMarkup(createElement(Probe))).toBe("undefined");
  });
});
