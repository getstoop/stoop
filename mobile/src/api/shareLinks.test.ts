import { describe, expect, it } from "vitest";
import { parseInviteLink } from "./invites";
import { inviteLink } from "./shareLinks";

describe("inviteLink", () => {
  it("is web's link on the server's origin", () => {
    expect(inviteLink("https://chat.example.org", "k3Xq9TzR", "The Stoop")).toBe(
      "https://chat.example.org/join/k3Xq9TzR?space=The+Stoop",
    );
  });

  it("reads back as the server and the code", () => {
    const link = inviteLink("http://192.168.1.20:8091", "k3Xq9TzR", "Tea & Cake #1? 50% 🎉/");
    expect(parseInviteLink(link)).toEqual({ origin: "http://192.168.1.20:8091", code: "k3Xq9TzR" });
  });
});
