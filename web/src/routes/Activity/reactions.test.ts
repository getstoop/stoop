import { describe, expect, it } from "vitest";
import type { ReactionCard } from "../../gen/stoop/chat/v1/activity_pb";
import type { MessageAuthor } from "../../gen/stoop/chat/v1/message_pb";
import type { Reaction } from "../../gen/stoop/chat/v1/reaction_pb";
import {
  isOpenReaction,
  reactionChips,
  reactionTarget,
  reactorsLine,
} from "./reactions";

const person = (displayName: string, username = ""): MessageAuthor =>
  ({ displayName, username }) as MessageAuthor;

const rosa = person("Rosa Lind");
const theo = person("Theo Marsh");
const dev = person("Dev Okafor");

const reaction = (emoji: string, n = 1): Reaction =>
  ({
    emoji,
    userIds: Array.from({ length: n }, (_, i) => `u${i}`),
  }) as Reaction;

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

// The line as the card shows it.
const line = (reactors: MessageAuthor[], count: number) => {
  const { names, others } = reactorsLine(reactors, count);
  return names + others;
};

describe("reactorsLine", () => {
  it("names one reactor", () => {
    expect(line([rosa], 1)).toBe("Rosa Lind");
  });

  it("names two with and", () => {
    expect(line([rosa, theo], 2)).toBe("Rosa Lind and Theo Marsh");
  });

  it("names the third of three, as a group conversation's title does", () => {
    expect(line([rosa, theo, dev], 3)).toBe(
      "Rosa Lind, Theo Marsh and Dev Okafor",
    );
  });

  it("counts the rest past two", () => {
    expect(line([rosa, theo, dev], 14)).toBe(
      "Rosa Lind, Theo Marsh and 12 others",
    );
  });

  it("says 1 other when the third is not sent", () => {
    expect(line([rosa, theo], 3)).toBe("Rosa Lind, Theo Marsh and 1 other");
  });

  it("keeps the count apart from the names, so only the names are cut", () => {
    expect(reactorsLine([rosa, theo, dev], 14)).toEqual({
      names: "Rosa Lind, Theo Marsh",
      others: " and 12 others",
    });
    expect(reactorsLine([rosa, theo, dev], 3).others).toBe("");
  });

  it("falls back to the username, then Someone", () => {
    expect(line([person("", "rosa")], 1)).toBe("rosa");
    expect(line([], 0)).toBe("Someone");
  });
});

describe("reactionChips", () => {
  it("shows every emoji up to six", () => {
    const six = ["👍", "🎉", "😂", "❤️", "👀", "🙌"].map((e) => reaction(e));
    expect(reactionChips(six)).toEqual({ shown: six, more: 0 });
  });

  it("cuts at six and counts the kinds left", () => {
    const ten = ["👍", "🎉", "😂", "❤️", "👀", "🙌", "🔥", "✅", "🍕", "🚀"].map(
      (e) => reaction(e),
    );
    const chips = reactionChips(ten);
    expect(chips.shown.map((r) => r.emoji)).toEqual([
      "👍",
      "🎉",
      "😂",
      "❤️",
      "👀",
      "🙌",
    ]);
    expect(chips.more).toBe(4);
  });

  it("shows nothing for no reactions", () => {
    expect(reactionChips([])).toEqual({ shown: [], more: 0 });
  });
});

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
