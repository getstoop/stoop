import type { EditorLine } from "@stoop/core/editor/lines";
import { describe, expect, it } from "vitest";
import { caretAtLineEnd, emojiInsert } from "./emojiInsert";

const ID = "0b0d5a3e-6f1c-4c55-9d2e-8a8f2a6c1d11";
const CAT = `<%${ID}:cat>`;

const para = (text: string, group = 0): EditorLine => ({
  block: "paragraph",
  depth: 0,
  group,
  runs: text ? [{ text, marks: [] }] : [],
});

describe("a pick from the composer's emoji picker", () => {
  it("puts a standard emoji in as itself, a space after it at a line's end", () => {
    expect(emojiInsert("👍", [], true)).toEqual({ text: "👍 " });
    expect(emojiInsert("👍", ["bold"], false)).toEqual({ text: "👍" });
  });

  it("puts a custom one in as its pill", () => {
    expect(emojiInsert(CAT, [], true)).toEqual({ mention: { kind: "emoji", id: ID, handle: "cat" }, after: " " });
    expect(emojiInsert(CAT, ["italic"], false)).toEqual({
      mention: { kind: "emoji", id: ID, handle: "cat" },
      after: "",
    });
  });

  it("puts a custom one in as its :name: in code and a link's words", () => {
    expect(emojiInsert(CAT, ["code"], true)).toEqual({ text: ":cat: " });
    expect(emojiInsert(CAT, ["link"], false)).toEqual({ text: ":cat:" });
  });

  it("adds no space in a code block", () => {
    expect(emojiInsert(CAT, ["codeblock"], true)).toEqual({ text: ":cat:" });
    expect(emojiInsert("👍", ["codeblock"], true)).toEqual({ text: "👍" });
  });
});

describe("the caret at its line's end", () => {
  it("is so at the end of a line and of the text, not inside one", () => {
    const lines = [para("hello"), para("world", 1)];
    expect(caretAtLineEnd(lines, 5)).toBe(true);
    expect(caretAtLineEnd(lines, 3)).toBe(false);
    expect(caretAtLineEnd(lines, 6)).toBe(false);
    expect(caretAtLineEnd(lines, 11)).toBe(true);
    expect(caretAtLineEnd(lines, 40)).toBe(true);
  });

  it("is so in an empty field and on an empty line", () => {
    expect(caretAtLineEnd([para("")], 0)).toBe(true);
    expect(caretAtLineEnd([para("ab"), para("", 1), para("cd", 2)], 3)).toBe(true);
  });

  it("counts a pill as its words", () => {
    const lines: EditorLine[] = [
      {
        block: "paragraph",
        depth: 0,
        group: 0,
        runs: [
          { text: "hi ", marks: [] },
          { mention: { kind: "emoji", id: ID, handle: "cat" }, marks: [] },
        ],
      },
    ];
    expect(caretAtLineEnd(lines, 3)).toBe(false);
    expect(caretAtLineEnd(lines, 8)).toBe(true);
  });

  // As the field holds them: "one\n\nnext", and "ab\n" then the last
  // line's holder.
  it("counts an empty line in a block as its line break, the last one's holder past the text", () => {
    const bullet = (text: string): EditorLine => ({ block: "bullet", depth: 0, group: 0, runs: text ? [{ text, marks: [] }] : [] });
    const lines = [bullet("one"), bullet(""), para("next", 1)];
    expect(caretAtLineEnd(lines, 4)).toBe(true);
    expect(caretAtLineEnd(lines, 5)).toBe(false);
    expect(caretAtLineEnd(lines, 9)).toBe(true);
    const last = [para("ab"), bullet("")];
    expect(caretAtLineEnd(last, 3)).toBe(true);
    expect(caretAtLineEnd(last, 4)).toBe(true);
  });
});
