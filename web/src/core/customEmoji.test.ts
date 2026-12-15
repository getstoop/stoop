import { create } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import { CustomEmojiSchema } from "../gen/stoop/chat/v1/emoji_pb";
import {
  emojiNameFromFile,
  isAnimated,
  searchCustomEmoji,
  typedEmojiName,
} from "./customEmoji";

const emoji = (name: string, fileId = "f", stillFileId = fileId) =>
  create(CustomEmojiSchema, { id: name, name, fileId, stillFileId });

describe("typedEmojiName", () => {
  it("lower-cases and turns spaces and hyphens into underscores", () => {
    expect(typedEmojiName("Good Soup")).toBe("good_soup");
    expect(typedEmojiName("party-pigeon")).toBe("party_pigeon");
  });

  it("leaves anything else for the server to refuse", () => {
    expect(typedEmojiName("good soup!")).toBe("good_soup!");
  });
});

describe("emojiNameFromFile", () => {
  it("drops the extension and keeps only what a name may hold", () => {
    expect(emojiNameFromFile("Bodega Cat.png")).toBe("bodega_cat");
    expect(emojiNameFromFile("party-pigeon (1).gif")).toBe("party_pigeon_1");
    expect(emojiNameFromFile("ship.it.webp")).toBe("shipit");
  });

  it("is at most 32 long", () => {
    expect(emojiNameFromFile(`${"a".repeat(40)}.png`)).toHaveLength(32);
  });
});

describe("isAnimated", () => {
  it("is an emoji with a still of its own", () => {
    expect(isAnimated(emoji("lgtm"))).toBe(false);
    expect(isAnimated(emoji("party_pigeon", "gif", "png"))).toBe(true);
  });
});

describe("searchCustomEmoji", () => {
  const list = [emoji("bodega_cat"), emoji("good_soup"), emoji("hydrant")];

  it("is the whole list for an empty query", () => {
    expect(searchCustomEmoji(list, "  ")).toBe(list);
  });

  it("matches part of a name, colons, case and spaces aside", () => {
    expect(searchCustomEmoji(list, ":Good Soup").map((e) => e.name)).toEqual([
      "good_soup",
    ]);
    expect(searchCustomEmoji(list, "a").map((e) => e.name)).toEqual([
      "bodega_cat",
      "hydrant",
    ]);
  });
});
