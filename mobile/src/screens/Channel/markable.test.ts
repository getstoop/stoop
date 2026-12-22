import { describe, expect, it } from "vitest";
import { clears, readOfPlace } from "../../notifications/clear";
import type { NotificationData } from "../../notifications/content";
import { markable } from "./markable";

const mention = (messageId: string): NotificationData => ({
  serverId: "a",
  itemId: `i-${messageId}`,
  kind: 1,
  spaceId: "space",
  channelId: "general",
  threadRootId: "",
  messageId,
});

describe("markable", () => {
  it("is the newest row drawn at the view's newest end", () => {
    expect(markable("m5", true, false)).toBe("m5");
  });

  it("is nothing before the rows are drawn, or short of the newest end", () => {
    expect(markable("m5", false, false)).toBe("");
    expect(markable("m5", true, true)).toBe("");
  });

  // Opened by a jump to m3, the newer rows unloaded: the server still
  // holds m2 and m8 unread, so their notifications stay until the newest
  // end is reached and the read goes out.
  it("keeps a jumped-to channel's notifications until its newest end is reached", () => {
    const place = { serverId: "a", channelId: "general" };
    const jumped = readOfPlace({ ...place, drawnTo: markable("m3", true, true) });
    expect(clears(jumped, mention("m2"))).toBe(false);
    expect(clears(jumped, mention("m8"))).toBe(false);
    const atNewest = readOfPlace({ ...place, drawnTo: markable("m9", true, false) });
    expect(clears(atNewest, mention("m2"))).toBe(true);
    expect(clears(atNewest, mention("m8"))).toBe(true);
  });
});
