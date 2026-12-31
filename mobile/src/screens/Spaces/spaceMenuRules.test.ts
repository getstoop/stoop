import { SpaceRole } from "@stoop/gen/stoop/chat/v1/space_pb";
import { describe, expect, it } from "vitest";
import { refetchesActivity } from "../../activity/feed";
import { touchesAlerts } from "../../api/alerts";
import { touchesSpace } from "../../api/channels";
import { touchesSpaces } from "../../api/spaces";
import {
  LEAVE_ACTION,
  LEAVE_CONFIRM,
  LEAVE_REFUSED,
  leaveConfirm,
  leaveKey,
  optionsLabel,
  spaceLeftEvent,
  spaceMenuItems,
} from "./spaceMenuRules";

describe("spaceMenuItems", () => {
  const leave = { action: "leave", label: "Leave space", danger: true };

  it("offers Leave space to a member and an admin", () => {
    expect(spaceMenuItems({ myRole: SpaceRole.MEMBER })).toEqual([leave]);
    expect(spaceMenuItems({ myRole: SpaceRole.ADMIN })).toEqual([leave]);
  });

  it("holds nothing for the owner", () => {
    expect(spaceMenuItems({ myRole: SpaceRole.OWNER })).toEqual([]);
  });
});

describe("the wording", () => {
  it("names the space on the button, as web does", () => {
    expect(optionsLabel("Book club")).toBe("Options for Book club");
  });

  it("asks before leaving, naming the space", () => {
    expect(LEAVE_ACTION).toBe("Leave space");
    expect(LEAVE_CONFIRM).toBe("Leave");
    expect(leaveConfirm("Book club")).toEqual({
      title: "Leave Book club?",
      body: "You won't see this space or anything in it. Coming back requires a new invite.",
    });
  });

  it("heads a refusal", () => {
    expect(LEAVE_REFUSED).toBe("Couldn't leave the space");
  });
});

describe("leaveKey", () => {
  it("is one for a space on a server, and another elsewhere", () => {
    expect(leaveKey("a", "s1")).toBe(leaveKey("a", "s1"));
    expect(leaveKey("a", "s1")).not.toBe(leaveKey("b", "s1"));
    expect(leaveKey("a", "s1")).not.toBe(leaveKey("a", "s2"));
  });
});

describe("spaceLeftEvent", () => {
  const event = spaceLeftEvent("s1", "me");

  it("reloads the space's channels, the rail and the badges", () => {
    expect(touchesSpace(event, "s1")).toBe(true);
    expect(touchesSpace(event, "s2")).toBe(false);
    expect(touchesSpaces(event)).toBe(true);
    expect(touchesAlerts(event)).toBe(true);
  });

  it("reloads the reader's Activity, and nobody else's", () => {
    expect(refetchesActivity(event, "me")).toBe(true);
    expect(refetchesActivity(event, "other")).toBe(false);
  });
});
