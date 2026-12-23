import { expect, it } from "vitest";
import { canRetryDispatch } from "./studioActions";

const app = (__stoopRound: unknown, locked = false) => ({
  version: "v1",
  state: { __stoopRound, locked },
});

it("accepts a second simultaneous action only inside the original round", () => {
  for (const id of [0, 4, "second"]) {
    expect(canRetryDispatch(app(id), app(id, true))).toBe(true);
    expect(canRetryDispatch(app(id), app(5))).toBe(false);
    expect(canRetryDispatch(app(id), app(undefined))).toBe(false);
    expect(canRetryDispatch(app(id), { ...app(id), version: "v2" })).toBe(
      false,
    );
  }
  for (const id of [undefined, null, "", false, 1.25, {}]) {
    expect(canRetryDispatch(app(id), app(id, true))).toBe(false);
  }
});

it("keeps the existing integration checks when a round ID is present", () => {
  const video = { ...app(7), capabilities: ["timeline", "media"] };
  expect(canRetryDispatch(video, video)).toBe(false);
  const github = { ...app(undefined), capabilities: ["github"] };
  expect(canRetryDispatch(github, github)).toBe(true);
  expect(canRetryDispatch(github, app(1))).toBe(false);
});
