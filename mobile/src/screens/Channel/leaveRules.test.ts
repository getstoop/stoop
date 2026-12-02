import { losesChannel } from "@stoop/core/channelHeader";
import { ChannelKind } from "@stoop/gen/stoop/chat/v1/channel_pb";
import { describe, expect, it } from "vitest";
import { touchesAlerts } from "../../api/alerts";
import { touchesSpace } from "../../api/channels";
import { touchesSpaces } from "../../api/spaces";
import { afterLeaveAnswer, channelLeftEvent, leaveConfirm, leaveKey, offersLeave } from "./leaveRules";

describe("offersLeave", () => {
  it("is for a private text channel of a space", () => {
    expect(offersLeave({ private: true, kind: ChannelKind.TEXT }, true)).toBe(true);
  });

  it("is never for a public channel", () => {
    expect(offersLeave({ private: false, kind: ChannelKind.TEXT }, true)).toBe(false);
  });

  it("is never for a direct message or a voice room", () => {
    expect(offersLeave({ private: true, kind: ChannelKind.TEXT }, false)).toBe(false);
    expect(offersLeave({ private: true, kind: ChannelKind.VOICE }, true)).toBe(false);
  });
});

describe("leaveKey", () => {
  it("is one for a channel on a server, and another elsewhere", () => {
    expect(leaveKey("a", "c1")).toBe(leaveKey("a", "c1"));
    expect(leaveKey("a", "c1")).not.toBe(leaveKey("b", "c1"));
    expect(leaveKey("a", "c1")).not.toBe(leaveKey("a", "c2"));
  });
});

describe("leaveConfirm", () => {
  it("asks in web's words, naming the channel as web does", () => {
    expect(leaveConfirm("book-club")).toEqual({
      title: "Leave book-club?",
      body: "You won't see this channel or anything in it. Coming back takes someone who manages channels adding you.",
    });
  });
});

describe("afterLeaveAnswer", () => {
  const onTop = { mounted: true, sameChannel: true, focused: true };

  it("acts while the screen is on top and shows the channel", () => {
    expect(afterLeaveAnswer(onTop)).toBe("act");
  });

  it("waits while another screen is over it", () => {
    expect(afterLeaveAnswer({ ...onTop, focused: false })).toBe("wait");
  });

  it("drops it once the screen shows another channel, on top or not", () => {
    expect(afterLeaveAnswer({ ...onTop, sameChannel: false })).toBe("drop");
    expect(afterLeaveAnswer({ ...onTop, sameChannel: false, focused: false })).toBe("drop");
  });

  it("drops it once the screen has gone", () => {
    expect(afterLeaveAnswer({ ...onTop, mounted: false })).toBe("drop");
    expect(afterLeaveAnswer({ mounted: false, sameChannel: true, focused: false })).toBe("drop");
  });
});

describe("channelLeftEvent", () => {
  const event = channelLeftEvent("s1", "c1");

  it("loses the channel for its screens, and no other", () => {
    expect(losesChannel(event, "s1", "c1", "me")).toBe(true);
    expect(losesChannel(event, "s1", "c2", "me")).toBe(false);
  });

  it("reloads its space's channels, the rail and the badges", () => {
    expect(touchesSpace(event, "s1")).toBe(true);
    expect(touchesSpace(event, "s2")).toBe(false);
    expect(touchesSpaces(event)).toBe(true);
    expect(touchesAlerts(event)).toBe(true);
  });
});
