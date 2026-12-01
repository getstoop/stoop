import { describe, expect, it } from "vitest";
import {
  identitySave,
  oneLine,
  serverInitial,
  waitForInstanceIcon,
} from "./serverIdentity";

describe("identitySave", () => {
  it("sends only the field that was edited", () => {
    expect(identitySave("Maple Street", null)).toEqual({
      request: { instanceName: "Maple Street" },
    });
    expect(identitySave(null, "Chat for the block.")).toEqual({
      request: { instanceDescription: "Chat for the block." },
    });
  });

  it("trims the name", () => {
    expect(identitySave("  Maple Street ", null)).toEqual({
      request: { instanceName: "Maple Street" },
    });
  });

  it("refuses an empty name on its field", () => {
    expect(identitySave("   ", "Chat for the block.")).toEqual({
      field: "instanceName",
      message: "Enter a server name.",
    });
  });

  it("sends an emptied description, which clears it", () => {
    expect(identitySave(null, "")).toEqual({
      request: { instanceDescription: "" },
    });
  });
});

describe("oneLine", () => {
  it("reads a description as the server keeps it", () => {
    expect(oneLine("  Chat for\n the   block. ")).toBe("Chat for the block.");
    expect(oneLine(" \n ")).toBe("");
  });
});

describe("serverInitial", () => {
  it("is the name's first letter, in capitals", () => {
    expect(serverInitial("maple street")).toBe("M");
    expect(serverInitial("  élan")).toBe("É");
  });

  it("keeps a character outside the basic plane whole", () => {
    expect(serverInitial("🌳 Maple")).toBe("🌳");
  });

  it("is empty for a name not loaded yet", () => {
    expect(serverInitial("")).toBe("");
  });
});

describe("waitForInstanceIcon", () => {
  const statuses = (...ids: string[]) => {
    let reads = 0;
    return {
      read: async () => ({
        instanceIconFileId: ids[Math.min(reads++, ids.length - 1)],
      }),
      reads: () => reads,
    };
  };

  it("answers at once when the status already names the upload", async () => {
    const status = statuses("new");
    let waits = 0;
    const wait = async () => void waits++;
    expect(await waitForInstanceIcon("new", status.read, { wait })).toEqual({
      instanceIconFileId: "new",
    });
    expect(waits).toBe(0);
  });

  it("reads again until the status names the upload", async () => {
    const status = statuses("old", "old", "new");
    let waits = 0;
    const wait = async () => void waits++;
    expect(await waitForInstanceIcon("new", status.read, { wait })).toEqual({
      instanceIconFileId: "new",
    });
    expect(status.reads()).toBe(3);
    expect(waits).toBe(2);
  });

  it("gives up when the icon never changes", async () => {
    const status = statuses("old");
    const wait = async () => {};
    expect(
      await waitForInstanceIcon("new", status.read, { tries: 4, wait }),
    ).toBeNull();
    expect(status.reads()).toBe(4);
  });
});
