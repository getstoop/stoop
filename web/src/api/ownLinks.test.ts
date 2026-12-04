import { describe, expect, it } from "vitest";
import { ownPagePath } from "./ownLinks";

const here = "http://192.168.1.20:8080";
const origins = [here, "https://chat.example.com"];

describe("ownPagePath", () => {
  it("is the path of a link to a page on this server", () => {
    expect(ownPagePath(`${here}/s/1/c/2?m=3#x`, origins)).toBe(
      "/s/1/c/2?m=3#x",
    );
    expect(ownPagePath(here, origins)).toBe("/");
  });

  it("reads the public address as this server too", () => {
    expect(ownPagePath("https://chat.example.com/join/CODE", origins)).toBe(
      "/join/CODE",
    );
  });

  it("is null for a link to anywhere else", () => {
    expect(ownPagePath("https://example.net/s/1", origins)).toBeNull();
    expect(ownPagePath("http://chat.example.com/s/1", origins)).toBeNull();
    expect(
      ownPagePath("https://chat.example.com.example.net/", origins),
    ).toBeNull();
    expect(ownPagePath("mailto:robin@example.org", origins)).toBeNull();
    expect(ownPagePath("not a link", origins)).toBeNull();
  });

  it("is null for what is not a page", () => {
    for (const path of [
      "/files/0190f3a2",
      "/auth/oidc/acme/start",
      "/hooks/abc",
      "/livekit/rtc",
      "/version",
    ])
      expect(ownPagePath(here + path, origins)).toBeNull();
    // A page whose name only starts the same way is still a page.
    expect(ownPagePath(`${here}/versions`, origins)).toBe("/versions");
  });

  it("is null for a link carrying a name, or a path that could leave", () => {
    expect(ownPagePath("https://robin:pw@chat.example.com/", origins)).toBe(
      null,
    );
    expect(ownPagePath(`${here}//evil.example.net/x`, origins)).toBeNull();
  });
});
