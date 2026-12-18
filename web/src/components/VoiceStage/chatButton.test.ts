import { describe, expect, it } from "vitest";
import { chatButtonLabel, chatMarkOf } from "./chatButton";

describe("chatMarkOf", () => {
  it("counts whenever there is a count, unread or not", () => {
    expect(chatMarkOf(2, true)).toEqual({ count: "2" });
    expect(chatMarkOf(1, false)).toEqual({ count: "1" });
    expect(chatMarkOf(150, true)).toEqual({ count: "99+" });
  });
  it("dots an unread room with no count, and leaves the rest", () => {
    expect(chatMarkOf(0, true)).toBe("dot");
    expect(chatMarkOf(0, false)).toBe(null);
  });
});

describe("chatButtonLabel", () => {
  it("names the action, and what waits behind a hidden chat", () => {
    expect(chatButtonLabel(false, { count: "3" })).toBe("Hide chat");
    expect(chatButtonLabel(true, null)).toBe("Show chat");
    expect(chatButtonLabel(true, { count: "1" })).toBe(
      "Show chat, 1 unread mention",
    );
    expect(chatButtonLabel(true, { count: "4" })).toBe(
      "Show chat, 4 unread mentions",
    );
    expect(chatButtonLabel(true, { count: "99+" })).toBe(
      "Show chat, 99+ unread mentions",
    );
    expect(chatButtonLabel(true, "dot")).toBe("Show chat, unread messages");
  });
});
