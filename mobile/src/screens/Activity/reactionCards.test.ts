import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import type { ReactionCard } from "@stoop/gen/stoop/chat/v1/activity_pb";
import type { Reaction } from "@stoop/gen/stoop/chat/v1/reaction_pb";
import { describe, expect, it } from "vitest";
import { reactionLabel, reactionPlace, reactionTarget } from "./reactionCards";

const reaction = (emoji: string, n = 1): Reaction =>
  ({ emoji, userIds: Array.from({ length: n }, (_, i) => `u${i}`) }) as Reaction;

const card = (over: Partial<ReactionCard> = {}): ReactionCard =>
  ({
    messageId: "m1",
    spaceId: "s1",
    channelId: "c1",
    threadRootId: "",
    preview: "See you there",
    reactions: [],
    reactors: [],
    reactorCount: 1,
    ...over,
  }) as ReactionCard;

describe("reactionTarget", () => {
  it("opens a channel message in its channel", () => {
    expect(reactionTarget(card())).toEqual({ kind: "channel", spaceId: "s1", channelId: "c1", messageId: "m1" });
  });

  it("opens a thread reply in its thread", () => {
    expect(reactionTarget(card({ threadRootId: "root" }))).toEqual({
      kind: "thread",
      spaceId: "s1",
      channelId: "c1",
      rootId: "root",
      messageId: "m1",
    });
  });

  it("opens a direct message in its conversation", () => {
    expect(reactionTarget(card({ spaceId: "" }))).toEqual({
      kind: "channel",
      spaceId: "",
      channelId: "c1",
      messageId: "m1",
    });
  });
});

describe("reactionPlace", () => {
  it("names the channel and the space", () => {
    expect(reactionPlace(card(), "general", "Book club")).toBe("#general · Book club");
  });

  it("says nothing of the thread for a thread reply", () => {
    expect(reactionPlace(card({ threadRootId: "root" }), "general", "Book club")).toBe("#general · Book club");
  });

  it("holds the channel's place while the names load", () => {
    expect(reactionPlace(card())).toBe("…");
    expect(reactionPlace(card(), "general")).toBe("#general");
  });

  it("says only that a conversation is one", () => {
    expect(reactionPlace(card({ spaceId: "" }))).toBe("Direct message");
  });
});

describe("reactionLabel", () => {
  const now = card({ latestAt: timestampFromDate(new Date()) });

  it("says the kind, who, where, the emoji with their counts, when, then the message", () => {
    expect(reactionLabel(now, "Rosa and Theo", "#general · Book club", [reaction("👍", 2), reaction("🎉")])).toBe(
      "Reaction, Rosa and Theo, #general · Book club, 👍 2 reactions, 🎉 1 reaction, just now: See you there",
    );
  });

  it("names a custom emoji as :name:", () => {
    expect(reactionLabel(now, "Rosa", "Direct message", [reaction("<%3f0c1d2e-4b5a-4c6d-8e7f-9a0b1c2d3e4f:party_cat>")])).toBe(
      "Reaction, Rosa, Direct message, :party_cat: 1 reaction, just now: See you there",
    );
  });

  it("ends at the time for a message with no words", () => {
    expect(reactionLabel({ ...now, preview: "" } as ReactionCard, "Rosa", "Direct message", [reaction("👍")])).toBe(
      "Reaction, Rosa, Direct message, 👍 1 reaction, just now",
    );
  });
});
