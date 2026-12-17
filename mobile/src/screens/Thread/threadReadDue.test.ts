import { describe, expect, it } from "vitest";
import { threadReadDue } from "./threadReadDue";

describe("threadReadDue", () => {
  it("has nothing to do while the count stands and nothing is unread", () => {
    expect(threadReadDue(3, 3, 0)).toBe("done");
  });

  it("reads a new reply, whoever wrote it", () => {
    expect(threadReadDue(3, 4, 0)).toBe("read");
    expect(threadReadDue(3, 4, 1)).toBe("read");
  });

  it("reads when something is unread at the same count", () => {
    expect(threadReadDue(4, 4, 1)).toBe("read");
  });

  it("always reads when asked again, and on opening", () => {
    expect(threadReadDue(-1, 4, 0)).toBe("read");
    expect(threadReadDue(-1, 1, 0)).toBe("read");
  });
});
