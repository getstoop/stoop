import { describe, expect, it } from "vitest";
import { serverContact } from "./serverContact";

describe("serverContact", () => {
  it("is nothing when the server has no contact", () => {
    expect(serverContact("")).toBeNull();
    expect(serverContact("   ")).toBeNull();
  });

  it("opens a link as it is, and shows it without the scheme", () => {
    expect(serverContact("https://forms.example/elm-street?ref=chat")).toEqual({
      kind: "link",
      href: "https://forms.example/elm-street?ref=chat",
      text: "forms.example/elm-street?ref=chat",
    });
  });

  it("drops a link's lone closing slash from what is shown", () => {
    expect(serverContact("https://elmstreet.example/")).toEqual({
      kind: "link",
      href: "https://elmstreet.example/",
      text: "elmstreet.example",
    });
  });

  it("opens an email address as a mailto", () => {
    expect(serverContact("hello@elmstreet.example")).toEqual({
      kind: "email",
      href: "mailto:hello@elmstreet.example",
      text: "hello@elmstreet.example",
    });
  });

  it("trims what surrounds the contact", () => {
    expect(serverContact("  hello@elmstreet.example\n")?.href).toBe(
      "mailto:hello@elmstreet.example",
    );
  });

  it("escapes an address so it cannot add to the mailto", () => {
    expect(
      serverContact("a@b.example?cc=x@y.example&subject=hi#there")?.href,
    ).toBe("mailto:a@b.example%3Fcc%3Dx@y.example%26subject%3Dhi%23there");
    expect(serverContact("first last+tag@b.example")?.href).toBe(
      "mailto:first%20last%2Btag@b.example",
    );
  });

  it("builds a mailto from an address holding half a surrogate pair", () => {
    expect(serverContact("a\uD83Db@b.example")?.href).toBe(
      "mailto:a%EF%BF%BDb@b.example",
    );
    expect(serverContact("a🌳@b.example")?.href).toBe(
      "mailto:a%F0%9F%8C%B3@b.example",
    );
  });

  it("takes only the lowercase https scheme for a link", () => {
    expect(serverContact("HTTPS://elmstreet.example")?.kind).toBe("email");
    expect(serverContact("http://elmstreet.example")?.kind).toBe("email");
    expect(serverContact("javascript:alert(1)")?.href).toBe(
      "mailto:javascript%3Aalert(1)",
    );
  });
});
