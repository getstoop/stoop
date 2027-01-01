import { describe, expect, it } from "vitest";
import { linkedPlace } from "./linkedPlace";

const message = { spaceId: "s1", channelId: "c1", messageId: "m1", threadRootId: "" };
const reply = { ...message, threadRootId: "root" };

describe("linkedPlace", () => {
  it("is on the channel's screen for its own message, and not for a thread's reply", () => {
    expect(linkedPlace(message, { channelId: "c1" })).toBe("here");
    expect(linkedPlace(reply, { channelId: "c1" })).toBe("elsewhere");
  });

  it("is on a thread's screen for its own reply alone", () => {
    expect(linkedPlace(reply, { channelId: "c1", rootId: "root" })).toBe("here");
    expect(linkedPlace(reply, { channelId: "c1", rootId: "other" })).toBe("elsewhere");
  });

  it("is under a thread for a message of its channel, its own root too", () => {
    expect(linkedPlace(message, { channelId: "c1", rootId: "root" })).toBe("under");
    expect(linkedPlace({ ...message, messageId: "root" }, { channelId: "c1", rootId: "root" })).toBe("under");
  });

  it("is elsewhere in any other channel", () => {
    expect(linkedPlace(message, { channelId: "c2" })).toBe("elsewhere");
    expect(linkedPlace(reply, { channelId: "c2", rootId: "root" })).toBe("elsewhere");
  });
});
