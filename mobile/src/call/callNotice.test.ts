import { describe, expect, it } from "vitest";
import type { SavedServer } from "../api/servers";
import { sharedLink } from "../links/sharedLink";
import { callNoticeLink, callNoticeText } from "./callNotice";

const server: SavedServer = { id: "home", origin: "https://chat.example:8443", name: "The Stoop", session: 1 };
const porch = { roomName: "Porch", spaceName: "Elm Street", meId: "me", names: {} };

describe("the call's notification", () => {
  it("names the room and the server, and the server alone until the room's name is known", () => {
    expect(callNoticeText(porch, server)).toBe("Porch · The Stoop");
    expect(callNoticeText({ ...porch, roomName: "" }, server)).toBe("The Stoop");
    expect(callNoticeText(undefined, server)).toBe("The Stoop");
  });

  it("links to the room as a shared link does", () => {
    const link = new URL(callNoticeLink({ serverId: "home", spaceId: "elm", channelId: "porch" }, server));
    expect(`${link.protocol}//${link.host}`).toBe("stoop://open");
    const param = (key: string) => link.searchParams.get(key) ?? "";
    expect(sharedLink(param("server"), param("path"))).toEqual({
      origin: server.origin,
      spaceId: "elm",
      channelId: "porch",
      threadRootId: "",
      messageId: "",
    });
  });
});
