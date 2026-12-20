import { describe, expect, it } from "vitest";
import { IdentityKind } from "../gen/stoop/access/v1/access_pb";
import type { Group } from "../gen/stoop/chat/v1/group_pb";
import { groupMentionClass, mentionClass } from "./mentionClasses";

const group = (handle: string, name: string, userIds: string[] = []): Group =>
  ({ id: handle, handle, name, userIds }) as unknown as Group;

describe("groupMentionClass", () => {
  it("fills the pill for someone in the group", () => {
    const crew = group("gardeners", "Garden crew", ["me-id"]);
    expect(groupMentionClass(crew, "me-id")).toBe("mention group me");
    expect(groupMentionClass(crew, "other")).toBe("mention group");
    expect(groupMentionClass(undefined, "me-id")).toBe("mention group");
  });
});

describe("mentionClass", () => {
  it("draws a person or a bot, from a member or a profile alike", () => {
    expect(mentionClass({ userId: "u1", kind: IdentityKind.PERSON })).toBe(
      "mention person",
    );
    expect(mentionClass({ userId: "u2", kind: IdentityKind.BOT })).toBe(
      "mention bot",
    );
    expect(
      mentionClass({ userId: "me-id", kind: IdentityKind.PERSON }, "me-id"),
    ).toBe("mention person me");
    expect(mentionClass(undefined, "me-id")).toBe("mention person");
  });
});
