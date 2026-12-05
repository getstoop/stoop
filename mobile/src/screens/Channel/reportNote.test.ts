import { REPORT_NOTE_MAX } from "@stoop/core/reports";
import { describe, expect, it } from "vitest";
import { clampNote, noteLength } from "./reportNote";

describe("noteLength", () => {
  it("counts an emoji as one character", () => {
    expect(noteLength("spam 😀")).toBe(6);
    expect("spam 😀".length).toBe(7);
  });
});

describe("clampNote", () => {
  it("leaves a note within the limit as it is", () => {
    const note = "a".repeat(REPORT_NOTE_MAX);
    expect(clampNote(note)).toBe(note);
  });

  it("allows the limit in emoji, which is more than the limit in UTF-16 units", () => {
    const note = "😀".repeat(REPORT_NOTE_MAX);
    expect(clampNote(note)).toBe(note);
  });

  it("cuts a longer note to the limit without splitting a character", () => {
    const cut = clampNote(`${"a".repeat(REPORT_NOTE_MAX - 1)}😀😀`);
    expect(noteLength(cut)).toBe(REPORT_NOTE_MAX);
    expect(cut.endsWith("😀")).toBe(true);
  });
});
