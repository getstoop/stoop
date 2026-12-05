import { describe, expect, it } from "vitest";
import { TERMS, TERMS_VERSION, termsGate } from "./terms";

describe("termsGate", () => {
  it("asks for the first time when nothing was accepted", () => {
    expect(termsGate(0, 1)).toBe("first");
    expect(termsGate(0, 3)).toBe("first");
  });

  it("asks again when an older version was accepted", () => {
    expect(termsGate(1, 2)).toBe("changed");
    expect(termsGate(2, 5)).toBe("changed");
  });

  it("lets through the bundled version and anything newer", () => {
    expect(termsGate(1, 1)).toBe("accepted");
    // Another client with newer terms, or a test seed's large number.
    expect(termsGate(1_000_000, 1)).toBe("accepted");
  });

  it("measures against the bundled version by default", () => {
    expect(termsGate(TERMS_VERSION)).toBe("accepted");
    expect(termsGate(TERMS_VERSION - 1)).not.toBe("accepted");
  });
});

describe("the terms file", () => {
  it("has a version the server will record", () => {
    // AcceptTerms refuses anything below 1.
    expect(Number.isInteger(TERMS_VERSION)).toBe(true);
    expect(TERMS_VERSION).toBeGreaterThanOrEqual(1);
  });

  it("is a title and sections of a heading and paragraphs, all with words", () => {
    expect(TERMS.title.trim()).not.toBe("");
    expect(typeof TERMS.placeholder).toBe("boolean");
    expect(TERMS.sections.length).toBeGreaterThan(0);
    for (const section of TERMS.sections) {
      expect(section.heading.trim()).not.toBe("");
      expect(section.paragraphs.length).toBeGreaterThan(0);
      for (const paragraph of section.paragraphs) {
        expect(typeof paragraph).toBe("string");
        expect(paragraph.trim()).not.toBe("");
      }
    }
  });

  it("gives every section its own heading", () => {
    const headings = TERMS.sections.map((section) => section.heading);
    expect(new Set(headings).size).toBe(headings.length);
  });

  it("says what is not allowed and who moderates", () => {
    const words = TERMS.sections
      .flatMap((section) => [section.heading, ...section.paragraphs])
      .join("\n");
    expect(words).toContain("not allowed");
    expect(words).toContain("getstoop LLC");
    expect(words).toContain("does not moderate");
    expect(words).toContain("operator");
  });
});
