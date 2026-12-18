import { describe, expect, it } from "vitest";
import { rowBold, rowMark, rowMarkLabel } from "./rowMarkRules";

const channel = { muted: false, unreadCount: 0, alertCount: 0 };

describe("rowMark", () => {
  it("shows nothing for a read channel", () => {
    expect(rowMark(channel, false)).toBeNull();
  });

  it("shows the unread dot for unread messages", () => {
    expect(rowMark({ ...channel, unreadCount: 4 }, false)).toBe("unread");
  });

  it("shows the mention count over the dot", () => {
    expect(rowMark({ ...channel, unreadCount: 4, alertCount: 1 }, false)).toBe("mentions");
  });

  it("shows the muted icon, and nothing waiting, for a muted channel", () => {
    expect(rowMark({ muted: true, unreadCount: 4, alertCount: 1 }, false)).toBe("muted");
    expect(rowMark({ muted: true, unreadCount: 4, alertCount: 1 }, true)).toBe("muted");
  });

  it("shows nothing waiting in a muted space", () => {
    expect(rowMark({ ...channel, unreadCount: 4, alertCount: 1 }, true)).toBeNull();
  });
});

describe("rowBold", () => {
  it("is bold only while something is waiting", () => {
    expect(rowBold("unread")).toBe(true);
    expect(rowBold("mentions")).toBe(true);
    expect(rowBold("muted")).toBe(false);
    expect(rowBold(null)).toBe(false);
  });
});

describe("rowMarkLabel", () => {
  it("says the mark as a screen reader hears it", () => {
    expect(rowMarkLabel("mentions", { alertCount: 1 })).toBe("1 mention");
    expect(rowMarkLabel("mentions", { alertCount: 3 })).toBe("3 mentions");
    expect(rowMarkLabel("unread", { alertCount: 0 })).toBe("unread");
    expect(rowMarkLabel("muted", { alertCount: 2 })).toBe("muted");
    expect(rowMarkLabel(null, { alertCount: 0 })).toBeNull();
  });
});
