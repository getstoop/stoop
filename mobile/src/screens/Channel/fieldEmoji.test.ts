import type { EditorLine } from "@stoop/core/editor/lines";
import { describe, expect, it } from "vitest";
import { emojiInLines } from "./fieldEmoji";

const party = { kind: "emoji" as const, id: "e1", handle: "party_time" };
const cat = { kind: "emoji" as const, id: "e2", handle: "cool__cat" };
const ada = { kind: "person" as const, id: "u1", handle: "ada" };

describe("emojiInLines", () => {
  it("is each custom emoji the field holds once, and no one else", () => {
    const lines: EditorLine[] = [
      { block: "paragraph", depth: 0, group: 0, runs: [{ text: "hi ", marks: [] }, { mention: party, marks: [] }] },
      {
        block: "quote",
        depth: 0,
        group: 1,
        runs: [
          { mention: ada, marks: [] },
          { mention: cat, marks: ["bold"] },
          { mention: party, marks: [] },
        ],
      },
    ];
    expect(emojiInLines(lines)).toBe("e1 e2");
    expect(emojiInLines([{ block: "paragraph", depth: 0, group: 0, runs: [] }])).toBe("");
  });
});
