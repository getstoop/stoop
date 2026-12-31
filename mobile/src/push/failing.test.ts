import { describe, expect, it } from "vitest";
import { pushFailing, setPushFailing, showsNotReaching } from "./failing";

describe("the servers failing", () => {
  it("are none until one fails, and none again once each has recovered", () => {
    expect(pushFailing()).toBe(false);
    setPushFailing("aaa111", true);
    setPushFailing("bbb222", true);
    setPushFailing("aaa111", false);
    expect(pushFailing()).toBe(true);
    setPushFailing("bbb222", false);
    expect(pushFailing()).toBe(false);
  });
});

describe("the not-reaching line", () => {
  it("shows only while a registration is failing and notifications are not refused", () => {
    expect(showsNotReaching(false, true)).toBe(true);
    expect(showsNotReaching(false, false)).toBe(false);
    expect(showsNotReaching(true, true)).toBe(false);
    expect(showsNotReaching(true, false)).toBe(false);
  });
});
