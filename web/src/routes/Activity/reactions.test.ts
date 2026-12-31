import { describe, expect, it } from "vitest";
import type { ReactionCard } from "../../gen/stoop/chat/v1/activity_pb";
import type { MessageAuthor } from "../../gen/stoop/chat/v1/message_pb";
import { isOpenReaction, reactionTarget } from "./reactions";

const person = (displayName: string, username = ""): MessageAuthor =>
  ({ displayName, username }) as MessageAuthor;

const rosa = person("Rosa Lind");

const card = (over: Partial<ReactionCard> = {}): ReactionCard =>
  ({
    messageId: "m1",
    spaceId: "s1",
    channelId: "c1",
    threadRootId: "",
    preview: "",
    reactions: [],
    reactors: [rosa],
    reactorCount: 1,
    ...over,
  }) as ReactionCard;

describe("reactionTarget", () => {
  it("opens a channel message in the Reactions tab", () => {
    expect(reactionTarget(card())).toEqual({
      to: "/activity/s/$spaceId/c/$channelId",
      params: { spaceId: "s1", channelId: "c1" },
      search: { tab: "reactions", m: "m1" },
    });
  });

  it("opens a thread reply in its thread", () => {
    expect(reactionTarget(card({ threadRootId: "root" })).search).toEqual({
      tab: "reactions",
      t: "root",
      m: "m1",
    });
  });

  it("opens a direct message in its conversation", () => {
    expect(reactionTarget(card({ spaceId: "" }))).toEqual({
      to: "/activity/dm/$channelId",
      params: { channelId: "c1" },
      search: { tab: "reactions", m: "m1" },
    });
  });
});

describe("isOpenReaction", () => {
  it("is open when its message was last opened and its channel shows", () => {
    expect(isOpenReaction(card(), { channelId: "c1", messageId: "m1" })).toBe(
      true,
    );
    expect(isOpenReaction(card(), { channelId: "c2", messageId: "m1" })).toBe(
      false,
    );
    expect(isOpenReaction(card(), { channelId: "c1", messageId: "m2" })).toBe(
      false,
    );
    expect(isOpenReaction(card(), { channelId: "c1" })).toBe(false);
  });
});
