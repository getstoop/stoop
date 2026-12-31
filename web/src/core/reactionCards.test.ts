import { describe, expect, it } from "vitest";
import type { MessageAuthor } from "../gen/stoop/chat/v1/message_pb";
import type { Reaction } from "../gen/stoop/chat/v1/reaction_pb";
import { reactionChips, reactorsLine } from "./reactionCards";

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
