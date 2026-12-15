import { create } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import { CustomEmojiSchema } from "../gen/stoop/chat/v1/emoji_pb";
import { ReactionSchema } from "../gen/stoop/chat/v1/reaction_pb";
import {
  customEmojiToken,
  customEmojiTokens,
  emojiNameFromFile,
  emojiSuggestions,
  indexCustomEmoji,
  isAnimated,
  pickerResults,
  reactionCustomEmoji,
  searchCustomEmoji,
  shownReactions,
  shownRecent,
  typedEmojiName,
} from "./customEmoji";
import { replaceShortcodes } from "./shortcodes";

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

const PARTY_ID = "00000000-0000-4000-8000-000000000004";
const GONE_ID = "00000000-0000-4000-8000-000000000005";
const party = create(CustomEmojiSchema, {
  id: PARTY_ID,
  name: "party_time",
  fileId: "a",
  stillFileId: "b",
});
const PARTY = `<%${PARTY_ID}:party_time>`;
const GONE = `<%${GONE_ID}:old_logo>`;
const index = indexCustomEmoji([party]);

describe("reactionCustomEmoji", () => {
  it("reads a whole token, and nothing else", () => {
    expect(reactionCustomEmoji(PARTY)).toEqual({
      kind: "emoji",
      id: PARTY_ID,
      handle: "party_time",
    });
    expect(customEmojiToken(party)).toBe(PARTY);
    expect(reactionCustomEmoji("👍")).toBeNull();
    expect(reactionCustomEmoji(`${PARTY} `)).toBeNull();
    expect(reactionCustomEmoji(`<@u:${PARTY_ID}:casey>`)).toBeNull();
  });
});

describe("shownReactions", () => {
  const reactions = [PARTY, "👍", GONE].map((emoji) =>
    create(ReactionSchema, { emoji, userIds: ["u"] }),
  );

  it("hides a removed emoji's reaction once the list is known", () => {
    expect(
      shownReactions(reactions, index).map((reaction) => reaction.emoji),
    ).toEqual([PARTY, "👍"]);
  });

  it("hides nothing while the list is unknown", () => {
    expect(shownReactions(reactions, null)).toBe(reactions);
  });
});

describe("shownRecent", () => {
  it("keeps a custom emoji only while the list has it", () => {
    expect(shownRecent([GONE, "👍", PARTY], index)).toEqual(["👍", PARTY]);
    expect(shownRecent([GONE, "👍", PARTY], null)).toEqual(["👍"]);
  });
});

describe("emojiSuggestions", () => {
  const rows = (list: ReturnType<typeof emoji>[], query: string) =>
    emojiSuggestions(list, query).map((row) =>
      row.kind === "custom" ? `custom ${row.emoji.name}` : row.shortcode.code,
    );
  const cats = Array.from({ length: 9 }, (_, at) => emoji(`cat_${at}`));

  it("puts the name typed in full first, of either kind", () => {
    expect(rows([emoji("bodega_cat")], "cat")[0]).toBe("cat");
    expect(rows(cats, "cat")[0]).toBe("cat");
    expect(rows([emoji("cats"), ...cats], "cats")[0]).toBe("custom cats");
  });

  it("puts the server's own next, keeping room for standard ones", () => {
    const found = rows(cats, "cat");
    expect(found).toHaveLength(8);
    expect(found.slice(1, 5)).toEqual([
      "custom cat_0",
      "custom cat_1",
      "custom cat_2",
      "custom cat_3",
    ]);
    expect(found.slice(5).every((row) => !row.startsWith("custom"))).toBe(true);
    expect(rows([emoji("bodega_cat")], "cat").slice(0, 2)).toEqual([
      "cat",
      "custom bodega_cat",
    ]);
  });

  it("gives the custom ones every place no standard one needs", () => {
    const ours = Array.from({ length: 9 }, (_, at) => emoji(`qq_${at}`));
    expect(rows(ours, "qq")).toHaveLength(8);
    expect(rows(ours, "qq").every((row) => row.startsWith("custom"))).toBe(
      true,
    );
  });

  it("offers nothing for nothing typed", () => {
    expect(emojiSuggestions(cats, "")).toEqual([]);
  });
});

describe("pickerResults", () => {
  const cats = Array.from({ length: 60 }, (_, at) => emoji(`cat_${at}`));

  it("puts the name typed in full first, then the server's own", () => {
    const found = pickerResults(cats, "cat");
    expect(found[0]).toBe("🐱");
    expect(found[1]).toBe(customEmojiToken(cats[0]));
    expect(found).toHaveLength(48);
    expect(found.slice(-3).every((result) => !result.startsWith("<%"))).toBe(
      true,
    );
    expect(pickerResults(cats, ":cat_7:")[0]).toBe(customEmojiToken(cats[7]));
  });
});

describe("replaceShortcodes with custom emoji", () => {
  const tokens = customEmojiTokens([party]);

  it("sends a custom emoji's :name: typed in full as its token", () => {
    expect(replaceShortcodes("go :party_time: :sob:", tokens)).toBe(
      `go ${PARTY} 😭`,
    );
    expect(replaceShortcodes("`:party_time:` :Party_Time:", tokens)).toBe(
      `\`:party_time:\` ${PARTY}`,
    );
    expect(replaceShortcodes(":party_tim:", tokens)).toBe(":party_tim:");
  });

  it('reads a name\'s underscores escaped, as the editor writes "__"', () => {
    const tight = create(CustomEmojiSchema, {
      id: GONE_ID,
      name: "party__time",
    });
    const both = customEmojiTokens([party, tight]);
    const TIGHT = customEmojiToken(tight);
    expect(replaceShortcodes(":party\\_\\_time:", both)).toBe(TIGHT);
    expect(
      replaceShortcodes("\\_\\_so\\_\\_ :party\\_\\_time: and \\_\\_on", both),
    ).toBe(`\\_\\_so\\_\\_ ${TIGHT} and \\_\\_on`);
    expect(replaceShortcodes(":party__time:", both)).toBe(TIGHT);
  });
});
