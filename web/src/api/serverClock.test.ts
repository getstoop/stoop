import { describe, expect, it } from "vitest";
import { clockOffset } from "./serverClock";

const minutes = (count: number) => count * 60 * 1000;
// The server's time when it answered, to the second as the header has it.
const serverNow = Date.parse("Sat, 19 Dec 2026 12:00:00 GMT");
const header = new Date(serverNow).toUTCString();

// The hook's use of it, on a fast and a slow clock: useRecentSignIn.test.ts.
describe("clockOffset", () => {
  it("is how far the server's clock is ahead of this one", () => {
    expect(clockOffset(header, serverNow - minutes(35))).toBe(minutes(35));
    expect(clockOffset(header, serverNow + minutes(35))).toBe(-minutes(35));
  });

  it("is no difference without a header it can read", () => {
    expect(clockOffset(null, serverNow)).toBe(0);
    expect(clockOffset("", serverNow)).toBe(0);
    expect(clockOffset("not a date", serverNow)).toBe(0);
  });
});
