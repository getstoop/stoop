import { describe, expect, it, vi } from "vitest";
import { tileFace } from "../components/serverTileFace";
import { iconAttempt, retryIcons, subscribeIconRetries } from "./iconRetries";

describe("iconRetries", () => {
  it("counts each server's retries apart, from none", () => {
    expect(iconAttempt("https://a.example")).toBe(0);
    retryIcons("https://a.example");
    expect(iconAttempt("https://a.example")).toBe(1);
    expect(iconAttempt("https://b.example")).toBe(0);
  });

  it("tells whoever listens, until they stop", () => {
    const listener = vi.fn();
    const stop = subscribeIconRetries(listener);
    retryIcons("https://c.example");
    expect(listener).toHaveBeenCalledOnce();
    stop();
    retryIcons("https://c.example");
    expect(listener).toHaveBeenCalledOnce();
  });

  it("gives an icon that failed another try, as a tile reads it", () => {
    const origin = "https://d.example";
    // What ServerTile keeps of a failure: the icon and the count it failed at.
    const failed = { id: "icon-1", attempt: iconAttempt(origin) };
    const face = () => tileFace("icon-1", "", failed.attempt === iconAttempt(origin) ? failed.id : "");
    expect(face()).toBe("letter");
    retryIcons(origin);
    expect(face()).toBe("loading");
  });
});
