import { describe, expect, it } from "vitest";
import { clears, readOfPlace } from "../../notifications/clear";
import type { NotificationData } from "../../notifications/content";
import { AT_LATEST, atNewestEdge, markable } from "./markable";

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
  it("is the newest row drawn while the list follows its newest end", () => {
    expect(markable("m5", true, true)).toBe("m5");
  });

  // Not following: short of the newest end, not landed yet, or scrolled
  // up with every row loaded, where an arrival is not brought into view.
  it("is nothing before the rows are drawn, or while the list is not following", () => {
    expect(markable("m5", false, true)).toBe("");
    expect(markable("m5", true, false)).toBe("");
  });

  // Opened by a jump to m3, the newer rows unloaded: the server still
  // holds m2 and m8 unread, so their notifications stay until the newest
  // end is reached and the read goes out.
  it("keeps a jumped-to channel's notifications until its newest end is reached", () => {
    const place = { serverId: "a", channelId: "general" };
    const jumped = readOfPlace({ ...place, drawnTo: markable("m3", true, false) });
    expect(clears(jumped, mention("m2"))).toBe(false);
    expect(clears(jumped, mention("m8"))).toBe(false);
    const atNewest = readOfPlace({ ...place, drawnTo: markable("m9", true, true) });
    expect(clears(atNewest, mention("m2"))).toBe(true);
    expect(clears(atNewest, mention("m8"))).toBe(true);
  });

  // Scrolled up, everything loaded: m9 arrives off screen. Its
  // notification stays, and goes once the reader is back at the bottom.
  it("keeps an arrival's notification while the reader is scrolled up", () => {
    const place = { serverId: "a", channelId: "general" };
    const away = readOfPlace({ ...place, drawnTo: markable("m9", true, false) });
    expect(clears(away, mention("m9"))).toBe(false);
    const back = readOfPlace({ ...place, drawnTo: markable("m9", true, true) });
    expect(clears(back, mention("m9"))).toBe(true);
  });
});

describe("atNewestEdge", () => {
  it("is so from as near the newest edge as the list follows a row from", () => {
    expect(atNewestEdge(0)).toBe(true);
    expect(atNewestEdge(AT_LATEST)).toBe(true);
    expect(atNewestEdge(AT_LATEST + 1)).toBe(false);
  });
});
