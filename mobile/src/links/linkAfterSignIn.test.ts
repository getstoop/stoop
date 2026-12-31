import { beforeEach, describe, expect, it } from "vitest";
import { dropKeptLink, keepLink, takeKeptLink } from "./linkAfterSignIn";

const place = (channelId: string) => ({ spaceId: "books", channelId, threadRootId: "", messageId: "m1" });

describe("the link kept through sign-in", () => {
  beforeEach(dropKeptLink);

  it("is taken once, by its server", () => {
    keepLink("abc123", place("general"));
    expect(takeKeptLink("zzz999")).toBeNull();
    expect(takeKeptLink("abc123")).toEqual(place("general"));
    expect(takeKeptLink("abc123")).toBeNull();
  });

  it("is the place alone, whatever else it was given with", () => {
    keepLink("abc123", { ...place("general"), origin: "https://chat.example.com" } as ReturnType<typeof place>);
    expect(takeKeptLink("abc123")).toEqual(place("general"));
  });

  it("is the last one kept", () => {
    keepLink("abc123", place("general"));
    keepLink("zzz999", place("random"));
    expect(takeKeptLink("abc123")).toBeNull();
    expect(takeKeptLink("zzz999")).toEqual(place("random"));
  });

  it("is let go when dropped", () => {
    keepLink("abc123", place("general"));
    dropKeptLink();
    expect(takeKeptLink("abc123")).toBeNull();
  });
});
