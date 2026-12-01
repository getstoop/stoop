import { describe, expect, it } from "vitest";
import { identityOf, serverIconSource } from "./identity";

const ORIGIN = "https://chat.maple.example";

describe("identityOf", () => {
  it("is the server's name, icon and description as its status gives them", () => {
    expect(
      identityOf(ORIGIN, {
        instanceName: "Maple Street",
        instanceIconFileId: "icon-1",
        instanceDescription: "Chat for the block.",
      }),
    ).toEqual({ name: "Maple Street", iconFileId: "icon-1", description: "Chat for the block." });
  });

  it("names a server with no name by its host, with no icon or description", () => {
    expect(identityOf(ORIGIN, { instanceName: "", instanceIconFileId: "", instanceDescription: "" })).toEqual({
      name: "chat.maple.example",
      iconFileId: "",
      description: "",
    });
  });
});

describe("serverIconSource", () => {
  it("is the server's file, asked for with no session", () => {
    expect(serverIconSource(ORIGIN, "icon-1")).toEqual({ uri: "https://chat.maple.example/files/icon-1" });
  });
});
