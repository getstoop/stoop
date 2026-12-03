import { describe, expect, it } from "vitest";
import { channelMute } from "./headerActions";
import {
  membersRowLabel,
  muteWords,
  pinnedRowLabel,
  titleMenuCloseLabel,
  titleMenuFrame,
  titleMenuHint,
} from "./titleMenuRules";

describe("titleMenuFrame", () => {
  it("stands closed between the back button and a capsule of two", () => {
    expect(titleMenuFrame(390, 2)).toEqual({
      closedLeft: 68,
      closedRight: 112,
      closedWidth: 210,
      openLeft: 8,
      openRight: 8,
      openWidth: 374,
    });
  });

  it("takes a capsule of one's room", () => {
    const frame = titleMenuFrame(390, 1);
    expect(frame.closedRight).toBe(68);
    expect(frame.closedWidth).toBe(254);
  });

  it("runs to the row's end with no capsule, and no gap for one", () => {
    const frame = titleMenuFrame(390, 0);
    expect(frame.closedRight).toBe(16);
    expect(frame.closedWidth).toBe(306);
  });

  it("opens to the same margins on any screen", () => {
    const frame = titleMenuFrame(320, 2);
    expect(frame.openLeft).toBe(8);
    expect(frame.openWidth).toBe(304);
    expect(frame.closedWidth).toBe(140);
  });

  it("never has a width below nothing", () => {
    expect(titleMenuFrame(0, 2).closedWidth).toBe(0);
    expect(titleMenuFrame(0, 2).openWidth).toBe(0);
  });
});

describe("titleMenuHint", () => {
  it("says a press opens the menu while it is closed", () => {
    expect(titleMenuHint("channel menu", false)).toBe("Opens the channel menu");
  });

  it("says a press closes it once open", () => {
    expect(titleMenuHint("channel menu", true)).toBe("Closes the channel menu");
  });
});

describe("titleMenuCloseLabel", () => {
  it("names the menu its X closes", () => {
    expect(titleMenuCloseLabel("channel menu")).toBe("Close channel menu");
  });
});

describe("muteWords", () => {
  it("offers Mute for a channel that is not muted", () => {
    expect(muteWords(channelMute("channel", false, false))).toBe("Mute");
  });

  it("offers Unmute once it is muted", () => {
    expect(muteWords(channelMute("channel", true, false))).toBe("Unmute");
  });

  it("says Muted for one its space mutes, whatever its own setting", () => {
    expect(muteWords(channelMute("channel", false, true))).toBe("Muted");
    expect(muteWords(channelMute("channel", true, true))).toBe("Muted");
  });
});

describe("pinnedRowLabel", () => {
  it("is the row's words until the count is known", () => {
    expect(pinnedRowLabel(undefined)).toBe("Pinned messages");
  });

  it("says how many, none included", () => {
    expect(pinnedRowLabel(3)).toBe("Pinned messages, 3");
    expect(pinnedRowLabel(0)).toBe("Pinned messages, 0");
  });
});

describe("membersRowLabel", () => {
  it("says how many", () => {
    expect(membersRowLabel(14)).toBe("Members, 14");
    expect(membersRowLabel(1)).toBe("Members, 1");
  });
});
