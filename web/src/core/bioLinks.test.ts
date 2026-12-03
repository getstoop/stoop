import { describe, expect, it } from "vitest";
import { bioParts } from "./bioLinks";

const link = (href: string) => ({ text: href, href });

describe("bioParts", () => {
  it("leaves plain text alone", () => {
    expect(bioParts("Runs the tool library.")).toEqual([
      { text: "Runs the tool library." },
    ]);
    expect(bioParts("")).toEqual([]);
  });

  it("links one address, keeping it as typed", () => {
    expect(bioParts("Find me at HTTPS://Example.com/Me ok")).toEqual([
      { text: "Find me at " },
      link("HTTPS://Example.com/Me"),
      { text: " ok" },
    ]);
  });

  it("links several", () => {
    expect(bioParts("http://a.test and https://b.test")).toEqual([
      link("http://a.test"),
      { text: " and " },
      link("https://b.test"),
    ]);
  });

  it("leaves trailing punctuation out", () => {
    expect(bioParts("See https://example.com.")).toEqual([
      { text: "See " },
      link("https://example.com"),
      { text: "." },
    ]);
    expect(bioParts("https://a.test, https://b.test!")).toEqual([
      link("https://a.test"),
      { text: ", " },
      link("https://b.test"),
      { text: "!" },
    ]);
  });

  it("handles brackets", () => {
    expect(bioParts("(https://example.com)")).toEqual([
      { text: "(" },
      link("https://example.com"),
      { text: ")" },
    ]);
    expect(bioParts("https://en.test/Foo_(bar)")).toEqual([
      link("https://en.test/Foo_(bar)"),
    ]);
  });

  it("links only http and https", () => {
    for (const text of [
      "www.example.com",
      "example.com",
      "mailto:a@b.test",
      "javascript:alert(1)",
      "ftp://example.com",
      "data:text/html,hi",
      "https://",
      "https://.",
      "see https://).",
    ]) {
      expect(bioParts(text)).toEqual([{ text }]);
    }
  });

  it("keeps < and & as text", () => {
    expect(bioParts("a & b https://x.test/?a=1&b=2 <3")).toEqual([
      { text: "a & b " },
      link("https://x.test/?a=1&b=2"),
      { text: " <3" },
    ]);
    // An angle bracket ends the address, as in messages.
    expect(bioParts("<b>https://x.test</b>")).toEqual([
      { text: "<b>" },
      link("https://x.test"),
      { text: "</b>" },
    ]);
  });
});
