import { describe, expect, it } from "vitest";
import {
  descriptionLength,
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

describe("identitySave: the description's length", () => {
  const refusal = {
    field: "instanceDescription",
    message: "The description must be 160 characters or fewer.",
  };

  it("lets 160 characters through and refuses 161", () => {
    expect(identitySave(null, "x".repeat(160))).toEqual({
      request: { instanceDescription: "x".repeat(160) },
    });
    expect(identitySave(null, "x".repeat(161))).toEqual(refusal);
  });

  it("counts an emoji as one character", () => {
    expect("🌳".repeat(160).length).toBe(320);
    expect("request" in identitySave(null, "🌳".repeat(160))).toBe(true);
    expect(identitySave(null, "🌳".repeat(161))).toEqual(refusal);
  });

  it("counts a run of spaces as the one space the server keeps", () => {
    const spaced = `${"x".repeat(80)}${" ".repeat(40)}${"y".repeat(79)}  `;
    expect(spaced.length).toBe(201);
    expect("request" in identitySave(null, spaced)).toBe(true);
    expect(identitySave(null, `${spaced}zz`)).toEqual(refusal);
  });
});

describe("descriptionLength", () => {
  it("counts characters of the line the server keeps", () => {
    expect(descriptionLength("")).toBe(0);
    expect(descriptionLength("  Chat for\n the   block. ")).toBe(19);
    expect(descriptionLength("🌳🌳 a")).toBe(4);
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
  const statuses = (...ids: (string | Error)[]) => {
    let reads = 0;
    return {
      read: async () => {
        const next = ids[Math.min(reads++, ids.length - 1)];
        if (next instanceof Error) throw next;
        return { instanceIconFileId: next };
      },
      reads: () => reads,
    };
  };

  it("answers at once when the status already names the upload", async () => {
    const status = statuses("new");
    let waits = 0;
    const wait = async () => void waits++;
    expect(await waitForInstanceIcon("new", status.read, { wait })).toBe(true);
    expect(waits).toBe(0);
  });

  it("reads again until the status names the upload", async () => {
    const status = statuses("old", "old", "new");
    let waits = 0;
    const wait = async () => void waits++;
    expect(await waitForInstanceIcon("new", status.read, { wait })).toBe(true);
    expect(status.reads()).toBe(3);
    expect(waits).toBe(2);
  });

  it("takes a failed read for not yet", async () => {
    const status = statuses("old", new Error("network"), "new");
    const wait = async () => {};
    expect(await waitForInstanceIcon("new", status.read, { wait })).toBe(true);
    expect(status.reads()).toBe(3);
  });

  it("gives up after twenty reads, failed ones included", async () => {
    const status = statuses("old", new Error("network"));
    const wait = async () => {};
    expect(await waitForInstanceIcon("new", status.read, { wait })).toBe(false);
    expect(status.reads()).toBe(20);
  });

  it("stops reading once the signal aborts", async () => {
    const status = statuses("old");
    const controller = new AbortController();
    const wait = async () => controller.abort();
    expect(
      await waitForInstanceIcon("new", status.read, {
        wait,
        signal: controller.signal,
      }),
    ).toBe(false);
    expect(status.reads()).toBe(1);
  });

  it("hands each read the signal, so leaving cancels one in flight", async () => {
    const controller = new AbortController();
    const seen: (AbortSignal | undefined)[] = [];
    const read = async (signal?: AbortSignal) => {
      seen.push(signal);
      return { instanceIconFileId: "new" };
    };
    await waitForInstanceIcon("new", read, { signal: controller.signal });
    expect(seen).toEqual([controller.signal]);
  });

  it("cuts its own wait short on abort", async () => {
    const status = statuses("old");
    const controller = new AbortController();
    const started = Date.now();
    const waiting = waitForInstanceIcon("new", status.read, {
      signal: controller.signal,
    });
    setTimeout(() => controller.abort(), 10);
    expect(await waiting).toBe(false);
    expect(Date.now() - started).toBeLessThan(900);
  });
});
