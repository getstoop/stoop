import { describe, expect, it } from "vitest";
import { identityOf, MAX_DESCRIPTION, serverIconSource } from "./identity";

const ORIGIN = "https://chat.maple.example";
const ICON = "01a23264-5708-7d98-81ab-e05af56c4963";
const status = (over: Partial<Parameters<typeof identityOf>[1]>) => ({
  instanceName: "Maple Street",
  instanceIconFileId: "",
  instanceDescription: "",
  ...over,
});

describe("identityOf", () => {
  it("is the server's name, icon and description as its status gives them", () => {
    expect(
      identityOf(ORIGIN, status({ instanceIconFileId: ICON, instanceDescription: "Chat for the block." })),
    ).toEqual({ name: "Maple Street", iconFileId: ICON, description: "Chat for the block." });
  });

  it("names a server with no name by its host, with no icon or description", () => {
    expect(identityOf(ORIGIN, status({ instanceName: "" }))).toEqual({
      name: "chat.maple.example",
      iconFileId: "",
      description: "",
    });
  });

  it.each(["../x", `${ICON}?invite=abc`, `${ICON}/../../version`, "icon-1", ` ${ICON}`])(
    "takes an icon id of %s for no icon",
    (id) => {
      expect(identityOf(ORIGIN, status({ instanceIconFileId: id })).iconFileId).toBe("");
    },
  );

  it("makes the description one line", () => {
    expect(identityOf(ORIGIN, status({ instanceDescription: "  Chat for\n\nthe block.\t Welcome. " })).description).toBe(
      "Chat for the block. Welcome.",
    );
  });

  it("stops the description at the server's own limit, counted in characters", () => {
    const { description } = identityOf(ORIGIN, status({ instanceDescription: "🪜".repeat(500) }));
    expect(Array.from(description)).toHaveLength(MAX_DESCRIPTION);
    expect(description).toBe("🪜".repeat(MAX_DESCRIPTION));
    expect(identityOf(ORIGIN, status({ instanceDescription: "a".repeat(MAX_DESCRIPTION) })).description).toHaveLength(
      MAX_DESCRIPTION,
    );
  });
});

describe("serverIconSource", () => {
  it("is the server's file, asked for with no session", () => {
    expect(serverIconSource(ORIGIN, ICON)).toEqual({ uri: `${ORIGIN}/files/${ICON}` });
  });

  it.each(["", undefined, "../x", `${ICON}?invite=abc`])("is nothing for an id of %s", (id) => {
    expect(serverIconSource(ORIGIN, id)).toBeNull();
  });
});
